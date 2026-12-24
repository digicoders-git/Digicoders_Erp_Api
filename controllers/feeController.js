// controllers/feeController.js
import Registration from "../models/regsitration.js";
import Fee from "../models/fee.js";
import QrCode from "../models/qrCode.js";
import Branch from "../models/branch.js";
import User from "../models/User.js";
import Hr from "../models/manageHr.js";
import Technology from "../models/technology.js";
import Tranning from "../models/tranning.js";
import { syncRegistrationFees } from "../helpers/syncFee.js";
import mongoose from "mongoose";
import crypto from "crypto";
import { sendSmsInstallmentReceived, sendSmsOtp, sendSmsFeeReminder } from "../utils/sendSMS.js";
import { sendEmail, sendInstallmentReceivedEmail, sendPaymentSuccessEmail, sendFeeReminderEmail } from "../utils/sendEmail.js";
import razorpay from "../utils/razorpay.js"

// Record a payment
export const recordPayment = async (req, res) => {
  try {
    const {
      registrationId,
      amount,
      paymentType,
      mode,
      isFullPaid,
      hrName,
      tnxStatus,
      qrcode,
      tnxId,
      remark,
      nextDueDate,
      dueRemark,
      cashAmount,
      onlineAmount,
      onlineMode,
    } = req.body;

    // Validate payment
    if (!registrationId || !mode) {
      return res.status(400).json({
        success: false,
        message: "Registration ID and payment mode are required",
      });
    }

    // Handle split payment (Cash + Online Both)
    if (mode === "both") {
      const cashAmt = Number(cashAmount);
      const onlineAmt = Number(onlineAmount);
      if (isNaN(cashAmt) || cashAmt <= 0 || isNaN(onlineAmt) || onlineAmt <= 0) {
        return res.status(400).json({
          success: false,
          message: "Both Cash Amount and Online Amount must be positive numbers",
        });
      }
      const safeOnlineMode = ["upi_qr", "online", "pos"].includes(onlineMode) ? onlineMode : "upi_qr";
      if (!tnxId) {
        return res.status(400).json({
          success: false,
          message: "Transaction ID / UTR is required for the online payment part",
        });
      }

      const registration = await Registration.findById(registrationId);
      if (!registration) {
        return res.status(404).json({
          success: false,
          message: "Registration not found",
        });
      }

      const admin = req.student || req.user;
      const img = req.file;
      const totalSplitAmount = cashAmt + onlineAmt;
      const cashPaidAmount = Number(registration.paidAmount) + cashAmt;
      const cashDueAmount = Math.max(Number(registration.dueAmount) - cashAmt, 0);

      const cashFeeData = {
        registrationId,
        totalFee: registration.totalFee,
        finalFee: registration.finalFee,
        paidAmount: cashPaidAmount,
        amount: cashAmt,
        dueAmount: cashDueAmount,
        paymentType,
        mode: "cash",
        tnxStatus: "paid",
        tnxId: `cash_${Date.now()}_${Math.floor(Math.random() * 100000)}`,
        remark: remark
          ? `[Split: Cash + ${safeOnlineMode.toUpperCase()}] ${remark}`
          : `Split Payment (Cash part)`,
        paidBy: admin?._id,
      };
      const cashFee = await Fee.create(cashFeeData);

      const onlineTnxStatus = safeOnlineMode === "pos" ? "paid" : "pending";
      const onlineFeeData = {
        registrationId,
        totalFee: registration.totalFee,
        finalFee: registration.finalFee,
        paidAmount:
          safeOnlineMode === "pos" ? cashPaidAmount + onlineAmt : cashPaidAmount,
        amount: onlineAmt,
        dueAmount:
          safeOnlineMode === "pos"
            ? Math.max(cashDueAmount - onlineAmt, 0)
            : cashDueAmount,
        paymentType,
        mode: safeOnlineMode,
        tnxStatus: onlineTnxStatus,
        tnxId,
        remark: remark
          ? `[Split: Cash + ${safeOnlineMode.toUpperCase()}] ${remark}`
          : `Split Payment (${safeOnlineMode.toUpperCase()} part)`,
        paidBy: admin?._id,
      };
      if (safeOnlineMode === "upi_qr" && qrcode) {
        onlineFeeData.qrcode = qrcode;
      }
      if (img) {
        onlineFeeData.image = {
          url: `/uploads/${img.filename}`,
          public_id: img?.filename,
        };
      }
      const onlineFee = await Fee.create(onlineFeeData);

      await syncRegistrationFees(registration._id);

      const updatedReg = await Registration.findById(registration._id);
      if (updatedReg && updatedReg.dueAmount === 0) {
        cashFee.tnxStatus = "full paid";
        await cashFee.save();
        if (onlineTnxStatus === "paid") {
          onlineFee.tnxStatus = "full paid";
          await onlineFee.save();
        }
      }

      try {
        const notifiedAmount = safeOnlineMode === "pos" ? totalSplitAmount : cashAmt;
        await sendSmsInstallmentReceived(registration.mobile, registration.studentName, notifiedAmount);
        await sendInstallmentReceivedEmail(registration.email, {
          studentName: registration.studentName,
          amount: notifiedAmount,
          dueAmount: updatedReg?.dueAmount > 0 ? updatedReg.dueAmount : null,
        });
      } catch (error) {
        console.error("Notification failed:", error);
      }

      if (nextDueDate !== undefined || dueRemark !== undefined) {
        if (updatedReg) {
          if (nextDueDate !== undefined) {
            updatedReg.nextDueDate = nextDueDate ? new Date(nextDueDate) : null;
          }
          if (dueRemark !== undefined) {
            updatedReg.dueRemark = dueRemark;
          }
          await updatedReg.save();
        }
      }

      return res.status(201).json({
        success: true,
        message: "Split payment (Cash + Online) recorded successfully",
        id: cashFee._id,
        fee: cashFee,
        onlineFee,
      });
    }

    if (!amount) {
      return res.status(400).json({
        success: false,
        message: "Registration ID, amount and payment mode are required",
      });
    }

    // Validate amount is a positive number
    const numericAmount = Number(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Amount must be a valid positive number",
      });
    }

    // Find registration
    const registration = await Registration.findById(registrationId);
    if (!registration) {
      return res.status(404).json({
        success: false,
        message: "Registration not found",
      });
    }

    let admin;
    admin = req.user;
    admin = req.student;
    const img = req.file;

    // Payment mode validation aur processing
    let finalTnxStatus = tnxStatus || "pending";
    let finalTnxId = tnxId;
    let paymentLink = null;

    if (mode === "cash") {
      // Cash payment - directly paid
      finalTnxStatus = "paid";
      finalTnxId = tnxId || `cash_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    } else if (mode === "upi_qr") {
      // UPI QR validation
      if (!tnxId) {
        return res.status(400).json({
          success: false,
          message: "Transaction ID required for UPI QR payment",
        });
      }
      finalTnxStatus = "pending";
    } else if (mode === "pos") {
      // POS validation
      if (!tnxId) {
        return res.status(400).json({
          success: false,
          message: "Transaction ID required for POS payment",
        });
      }
      finalTnxStatus = "paid";
    } else if (mode === "online") {
      // Online payment validation
      if (!tnxId) {
        return res.status(400).json({
          success: false,
          message: "Transaction ID required for online payment",
        });
      }
      finalTnxStatus = "pending";
    } else if (mode === "payment_link") {
      // Razorpay payment link generation
      if (razorpay) {
        try {
          paymentLink = await razorpay.paymentLink.create({
            amount: numericAmount * 100, // Amount in paise
            currency: "INR",
            description: `DigiCoders Fee Payment - ${registration.studentName}`,
            customer: {
              name: registration.studentName,
              contact: `+91${registration.mobile}`,
              email: registration.email
            },
            notify: {
              sms: true,
              email: true
            },
            reminder_enable: true,
            callback_url: `${process.env.BACKEND_URL}/api/fee/verify-payment-link`,
            callback_method: "get"
          });

          finalTnxStatus = "pending";
          finalTnxId = paymentLink.id;

        } catch (error) {
          console.error("Razorpay error:", error);
          finalTnxStatus = "pending";
          finalTnxId = `manual_${Date.now()}`;
        }
      } else {
        // Razorpay not configured, set manual payment
        finalTnxStatus = "pending";
        finalTnxId = `manual_${Date.now()}`;
      }
    } else {
      return res.status(400).json({
        success: false,
        message: "Invalid payment mode. Use: cash, upi_qr, pos, online, or payment_link",
      });
    }

    const paidAmount = mode === "payment_link"
      ? Number(registration.paidAmount)
      : Number(registration.paidAmount) + numericAmount;

    const dueAmount = mode === "payment_link"
      ? Number(registration.dueAmount)
      : Math.max(Number(registration.dueAmount) - numericAmount, 0);

    // Build fee object
    const feeData = {
      registrationId,
      totalFee: registration.totalFee,
      finalFee: registration.finalFee,
      paidAmount: paidAmount,
      amount: numericAmount, // Use validated numeric amount
      dueAmount: dueAmount,
      paymentType,
      mode,
      tnxStatus: finalTnxStatus,
      tnxId: finalTnxId,
      remark,
      paidBy: admin?._id,
      paymentLink: paymentLink?.short_url || null,
    };

    // Add qrcode only for upi_qr mode and if provided
    if (mode === "upi_qr" && qrcode) {
      feeData.qrcode = qrcode;
    }

    // Add image if provided
    if (img) {
      feeData.image = {
        url: `/uploads/${img.filename}`,
        public_id: img?.filename,
      };
    }

    const fee = await Fee.create(feeData);

        if (mode !== "payment_link" && finalTnxStatus !== "pending") {
      await syncRegistrationFees(registration._id);
      if (dueAmount === 0) {
        fee.tnxStatus = "full paid";
        await fee.save();
      }
    }

    // Send notifications for successful payment
    if (mode !== "payment_link" && finalTnxStatus === "paid") {
      try {
        await sendSmsInstallmentReceived(registration.mobile, registration.studentName, numericAmount);
        await sendInstallmentReceivedEmail(registration.email, {
          studentName: registration.studentName,
          amount: numericAmount,
          dueAmount: dueAmount > 0 ? dueAmount : null,
        });
      } catch (error) {
        console.error("Notification failed:", error);
      }
    }

    // Save nextDueDate and dueRemark to registration if provided
    if (nextDueDate !== undefined || dueRemark !== undefined) {
      const regToUpdate = await Registration.findById(registrationId);
      if (regToUpdate) {
        if (nextDueDate !== undefined) {
          regToUpdate.nextDueDate = nextDueDate ? new Date(nextDueDate) : null;
        }
        if (dueRemark !== undefined) {
          regToUpdate.dueRemark = dueRemark;
        }
        await regToUpdate.save();
      }
    }

    res.status(201).json({
      success: true,
      message: "Payment recorded successfully",
      id: fee._id,
      fee,
      paymentLink: paymentLink?.short_url || null,
    });
  } catch (error) {
    console.error("Record payment error:", error);
    res.status(500).json({
      success: false,
      message: "Error recording payment",
      error: error.message,
    });
  }
};


// Payment verification for payment link
export const verifyFeePaymentLink = async (req, res) => {
  try {
    const {
      razorpay_payment_id,
      razorpay_payment_link_id,
      razorpay_payment_link_status,
    } = req.query;


    if (razorpay_payment_link_status === 'paid' && razorpay_payment_id && razorpay_payment_link_id) {
      // Find fee record by payment link ID
      const feeRecord = await Fee.findOne({ tnxId: razorpay_payment_link_id });

      if (feeRecord) {
        // Get registration details
        const registration = await Registration.findById(feeRecord.registrationId);
        const paid = Number(feeRecord.amount);
        const currentDue = Number(registration.dueAmount);
        const newDue = Math.max(currentDue - paid, 0);

        // Update fee status
        feeRecord.tnxId = razorpay_payment_id;
        feeRecord.paidAmount = Number(feeRecord.paidAmount) + paid,
          feeRecord.dueAmount = newDue,
          feeRecord.tnxStatus = newDue === 0 ? "full paid" : "paid";
        feeRecord.status = "accepted"
        await feeRecord.save();

        // Update registration payment status
        if (registration) {
          await syncRegistrationFees(registration._id);

          // Send confirmation
          try {
            await sendSmsInstallmentReceived(registration.mobile, registration.studentName, paid);
            await sendPaymentSuccessEmail(registration.email, {
              studentName: registration.studentName,
              training: "Fee Payment",
              technology: "",
              paymentId: razorpay_payment_id,
              amount: paid,
              mobile: registration.mobile,
            });
          } catch (error) {
            console.error("Notification failed:", error);
          }
        }
return res.redirect(
          `${process.env.FRONTEND_URL}/receipt/${feeRecord._id}`,)
        // return res.status(200).json({
        //   success: true,
        //   message: "Payment verified and status updated successfully",
        //   data: {
        //     feeId: feeRecord._id,
        //     registrationId: registration._id,
        //     studentName: registration.studentName,
        //     paymentId: razorpay_payment_id
        //   }
        // });
      } else {
        return res.status(404).json({
          success: false,
          message: "Fee record not found for this payment link"
        });
      }
    } else {
      if (razorpay_payment_link_id) {
        const feeRecord = await Fee.findOne({ tnxId: razorpay_payment_link_id });
        if (feeRecord) {
          feeRecord.tnxStatus = "failed";
          feeRecord.status = "rejected"
          await feeRecord.save();
        }
      }


      return res.status(400).json({
        success: false,
        message: "Payment verification failed - invalid payment status"
      });
    }
  } catch (error) {
    console.error("Fee payment verification error:", error);
    return res.status(500).json({
      success: false,
      message: "Payment verification failed",
      error: error.message
    });
  }
};

// Payment callback handler for fee
export const handleFeePaymentCallback = async (req, res) => {
  try {
    const {
      razorpay_payment_id,
      razorpay_payment_link_id,
      razorpay_payment_link_status,
    } = req.query;


    if (razorpay_payment_id && razorpay_payment_link_id && razorpay_payment_link_status === 'paid') {
      // Find fee record by payment link ID
      const feeRecord = await Fee.findOne({ tnxId: razorpay_payment_link_id });

      if (feeRecord) {

        const registration = await Registration.findById(feeRecord.registrationId);
        const newPaidAmount = Number(registration.paidAmount) + Number(feeRecord.amount);
        const newDueAmount = Number(registration.dueAmount) - Number(feeRecord.amount);

        // Update fee status
        feeRecord.tnxStatus = newDueAmount === 0 ? "full paid" : "paid";
        feeRecord.tnxId = razorpay_payment_id;
        await feeRecord.save();

        // Update registration payment status
        if (registration) {
          registration.paidAmount = newPaidAmount;
          registration.dueAmount = newDueAmount;
          
          // Auto-update training fee status based on due amount
          if (newDueAmount === 0) {
            registration.trainingFeeStatus = "full paid";
            registration.tnxStatus = "full paid";
            // Ensure fee record also shows full paid
            feeRecord.tnxStatus = "full paid";
            await feeRecord.save();
          } else if (newPaidAmount > 0) {
            registration.trainingFeeStatus = "partial";
            registration.tnxStatus = "paid";
          } else {
            registration.trainingFeeStatus = "pending";
            registration.tnxStatus = "pending";
          }
          
          await registration.save();

          // Send confirmation
          try {
            await sendSmsInstallmentReceived(registration.mobile, registration.studentName, feeRecord.amount);
            await sendPaymentSuccessEmail(registration.email, {
              studentName: registration.studentName,
              training: "Fee Payment",
              technology: "",
              paymentId: razorpay_payment_id,
              amount: feeRecord.amount,
              mobile: registration.mobile,
            });
          } catch (error) {
            console.error("Notification failed:", error);
          }
        }

        console.log('Fee payment status updated successfully');
      } else {
        console.log('Fee record not found for payment link ID:', razorpay_payment_link_id);
      }

      res.redirect(`${process.env.FRONTEND_URL}/receipt/${feeRecord._id}`);
    } else {

      console.log('Fee payment failed or incomplete');
      res.redirect(`${process.env.FRONTEND_URL}/payment/failed`);
    }
  } catch (error) {
    console.error("Fee payment callback error:", error);
    res.redirect(`${process.env.FRONTEND_URL}/payment/failed`);
  }
};

//get all payments
// export const getallPayments = async (req, res) => {
//   try {
//     const payments = await Fee.find()
//       .populate(
//         "registrationId",
//         "studentName email mobile userid fatherName collegeName"
//       )
//       .populate("qrcode")
//       .sort({ paymentDate: -1 });
//     res.status(200).json({
//       success: true,
//       data: payments,
//     });
//   } catch (error) {
//     res.status(500).json({
//       success: false,
//       message: "Error fetching payments",
//       error: error.message,
//     });
//   }
// };
// controllers/feeController.js

// backend controller mein yeh changes karein:


export const getallPayments = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      sortBy = "paymentDate",
      sortOrder = "desc",
      branch,
      batch,
      minPaid,
      maxPaid,
      due,
      startDate,
      endDate,
      tnxStatus,
      paymentType,
      mode,
      status,
      qrcode,
      paidByRole,
    } = req.query;

    const skip = (page - 1) * limit;
    const loggedInUser = req.user;
    const sessionYear = req.headers["x-session-year"] || req.query.sessionYear;

    // 🔐 ROLE BASED BRANCH CONTROL (ONLY ONE SOURCE OF TRUTH)
    let effectiveBranch = null;

    if (loggedInUser.role !== "Super Admin") {
      if (loggedInUser.email !== "ankul@gmail.com") {
        effectiveBranch = loggedInUser.branch; // force user branch
      }
    } else if (branch) {
      effectiveBranch = branch; // super admin selected branch
    }

    // 🎯 MATCH OBJECT (Fee fields only)
    const match = {};

    if (status) match.status = status;
    if (tnxStatus) match.tnxStatus = tnxStatus;
    if (paymentType) match.paymentType = paymentType;
    if (mode) match.mode = mode;
    if (qrcode) match.qrcode = new mongoose.Types.ObjectId(qrcode);

    if (paidByRole === "admin") {
      match.$or = [{ paidBy: { $exists: false } }, { paidBy: null }];
    } else if (paidByRole === "student") {
      match.paidBy = { $exists: true, $ne: null };
    }

    // 💰 Paid Amount
    if (minPaid || maxPaid) {
      match.paidAmount = {};
      if (minPaid) match.paidAmount.$gte = Number(minPaid);
      if (maxPaid) match.paidAmount.$lte = Number(maxPaid);
    }

    // 💸 Due Amount
    if (due === "yes") match.dueAmount = { $gt: 0 };
    if (due === "no") match.dueAmount = { $eq: 0 };

    // 📅 Date Range
    if (startDate || endDate) {
      match.paymentDate = {};
      if (startDate) match.paymentDate.$gte = new Date(startDate);
      if (endDate) match.paymentDate.$lte = new Date(endDate);
    }

    // 🗓️ Session Year Filter (applied after registration lookup so 2027+ students' fees show under their sessionYear)
    let sessionYearMatch = [];
    if (sessionYear && sessionYear !== "All" && sessionYear !== "") {
      const yearInt = parseInt(sessionYear, 10);
      if (!isNaN(yearInt)) {
        const start = new Date(`${yearInt}-01-01T00:00:00.000Z`);
        const end = new Date(`${yearInt}-12-31T23:59:59.999Z`);
        sessionYearMatch = [
          {
            $match: {
              $or: [
                { "registration.sessionYear": String(yearInt) },
                {
                  $and: [
                    {
                      $or: [
                        { "registration.sessionYear": { $exists: false } },
                        { "registration.sessionYear": null },
                        { "registration.sessionYear": "" },
                      ],
                    },
                    { paymentDate: { $gte: start, $lte: end } },
                  ],
                },
              ],
            },
          },
        ];
      }
    }

    // 🚀 AGGREGATION PIPELINE
    const pipeline = [
      {
        $lookup: {
          from: "registrations",
          localField: "registrationId",
          foreignField: "_id",
          as: "registration",
        },
      },
      { $unwind: "$registration" },

      ...sessionYearMatch,

      // 🔐 BRANCH FILTER (APPLIED BEFORE POPULATION)
      ...(loggedInUser.email === "ankul@gmail.com"
        ? [
          {
            $match: {
              "registration.branch": {
                $in: [
                  new mongoose.Types.ObjectId("69eb32bc8e8bb1433f7cbc25"),
                  new mongoose.Types.ObjectId("69eb32d28e8bb1433f7cbc4e")
                ]
              },
            },
          },
        ]
        : effectiveBranch
        ? [
          {
            $match: {
              "registration.branch": new mongoose.Types.ObjectId(
                effectiveBranch
              ),
            },
          },
        ]
        : []),

      // 🎯 Batch filter (APPLIED BEFORE POPULATION)
      ...(batch
        ? [
          {
            $match: {
              "registration.batch": new mongoose.Types.ObjectId(batch),
            },
          },
        ]
        : []),

      // Populate branch
      {
        $lookup: {
          from: "branches",
          localField: "registration.branch",
          foreignField: "_id",
          as: "registration.branch",
        },
      },
      {
        $unwind: {
          path: "$registration.branch",
          preserveNullAndEmptyArrays: true,
        },
      },

      // Populate batch
      {
        $lookup: {
          from: "batches",
          localField: "registration.batch",
          foreignField: "_id",
          as: "registration.batch",
        },
      },

      // 🔍 SEARCH
      ...(search
        ? [
          {
            $match: {
              $or: [
                { "registration.studentName": { $regex: search, $options: "i" } },
                { "registration.email": { $regex: search, $options: "i" } },
                { "registration.mobile": { $regex: search, $options: "i" } },
                { tnxId: { $regex: search, $options: "i" } },
                { receiptNo: { $regex: search, $options: "i" } },
              ],
            },
          },
        ]
        : []),

      // ✅ Fee based filters
      { $match: match },

      // 🧾 QR CODE
      {
        $lookup: {
          from: "qrcodes",
          localField: "qrcode",
          foreignField: "_id",
          as: "qrcode",
        },
      },
      {
        $unwind: {
          path: "$qrcode",
          preserveNullAndEmptyArrays: true,
        },
      },

      // 🧾 SORT + PAGINATION
      { $sort: { [sortBy]: sortOrder === "asc" ? 1 : -1 } },
      { $skip: Number(skip) },
      { $limit: Number(limit) },
    ];

    const payments = await Fee.aggregate(pipeline);

    // 📊 COUNT PIPELINE (SAME LOGIC)
    const countPipeline = [
      {
        $lookup: {
          from: "registrations",
          localField: "registrationId",
          foreignField: "_id",
          as: "registration",
        },
      },
      { $unwind: "$registration" },

      ...sessionYearMatch,

      ...(loggedInUser.email === "ankul@gmail.com"
        ? [
          {
            $match: {
              "registration.branch": {
                $in: [
                  new mongoose.Types.ObjectId("69eb32bc8e8bb1433f7cbc25"),
                  new mongoose.Types.ObjectId("69eb32d28e8bb1433f7cbc4e")
                ]
              },
            },
          },
        ]
        : effectiveBranch
        ? [
          {
            $match: {
              "registration.branch": new mongoose.Types.ObjectId(
                effectiveBranch
              ),
            },
          },
        ]
        : []),

      ...(batch
        ? [
          {
            $match: {
              "registration.batch": new mongoose.Types.ObjectId(batch),
            },
          },
        ]
        : []),

      ...(search
        ? [
          {
            $match: {
              $or: [
                { "registration.studentName": { $regex: search, $options: "i" } },
                { "registration.email": { $regex: search, $options: "i" } },
                { tnxId: { $regex: search, $options: "i" } },
                { receiptNo: { $regex: search, $options: "i" } },
              ],
            },
          },
        ]
        : []),

      { $match: match },
      { $count: "total" },
    ];

    const totalResult = await Fee.aggregate(countPipeline);
    const total = totalResult[0]?.total || 0;

    // Get filter options
    const branches = await mongoose.connection.db.collection("branches").find({ isActive: true }).toArray();
    const batches = await mongoose.connection.db.collection("batches").find({ isActive: true }).toArray();
    const qrcodes = await mongoose.connection.db.collection("qrcodes").find({ isActive: true }).toArray();

    res.status(200).json({
      success: true,
      data: payments,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
      filters: {
        branches,
        batches,
        qrcodes,
        tnxStatuses: ["pending", "paid", "failed", "full paid"],
        paymentTypes: ["registration", "installment", "full"],
        modes: ["cash", "upi_qr", "pos", "online", "payment_link"],
      },
    });
  } catch (error) {
    console.error("Error fetching payments:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching payments",
      error: error.message,
    });
  }
};


// Get payment history for a registration
export const getPaymentHistory = async (req, res) => {
  try {
    const { registrationId } = req.params;

    const payments = await Fee.find({ registrationId: registrationId }).sort({
      createdAt: -1,
    });

    return res.status(200).json({
      success: true,
      data: payments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching payment history",
      error: error.message,
    });
  }
};
export const getPaymentHistoryToken = async (req, res) => {
  try {
    const id = req.student;
    const payments = await Fee.find({ registrationId: id }).sort({
      createdAt: -1,
    });

    return res.status(200).json({
      success: true,
      data: payments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error fetching payment history",
      error: error.message,
    });
  }
};

// Check dues for a registration
export const checkDues = async (req, res) => {
  try {
    const { registrationId } = req.params;

    const registration = await Registration.findById(registrationId);
    if (!registration) {
      return res.status(404).json({
        success: false,
        message: "Registration not found",
      });
    }

    res.status(200).json({
      success: true,
      data: {
        totalFee: registration.totalFee,
        paidAmount: registration.paidAmount,
        remainingFee: registration.dueAmount,
        paymentStatus: registration.paymentStatus,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error checking dues",
      error: error.message,
    });
  }
};

export const changeStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // Validate status
    if (!status || !["accepted", "rejected", "new"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid status",
      });
    }

    // Find fee
    const FeeData = await Fee.findById(id);
    if (!FeeData) {
      return res.status(404).json({
        success: false,
        message: "Fee Data not found",
      });
    }

    const Student = await Registration.findById({
      _id: FeeData.registrationId,
    });
    if (!Student)
      return res
        .status(404)
        .json({ message: "registration data is not found" });

    // Update logic based on status transition
    if (status === "accepted" && FeeData.status !== "accepted") {
      FeeData.status = "accepted";
      await FeeData.save();

      // Sync student's payment totals from database
      await syncRegistrationFees(Student._id);
      
      // Fetch updated student dues to decide if it is full paid
      const updatedStudent = await Registration.findById(Student._id);
      FeeData.tnxStatus = updatedStudent.dueAmount === 0 ? "full paid" : "paid";
      await FeeData.save();
    } else if (status === "rejected" && FeeData.status !== "rejected") {
      FeeData.status = "rejected";
      FeeData.tnxStatus = "failed";
      await FeeData.save();

      // Sync student's payment totals from database
      await syncRegistrationFees(Student._id);

      if (FeeData.paymentType === "registration") {
        const updatedStudent = await Registration.findById(Student._id);
        updatedStudent.tnxStatus = "failed";
        await updatedStudent.save();
      }
    } else if (status === "new" && FeeData.status !== "new") {
      FeeData.status = "new";
      FeeData.tnxStatus = "pending";
      await FeeData.save();

      // Sync student's payment totals from database
      await syncRegistrationFees(Student._id);
    }

    FeeData.status = status;
    FeeData.verifiedBy = req.user.id;
    await FeeData.save();

    res.status(200).json({
      success: true,
      message: "FeeData status updated successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error updating FeeData status",
      error: error.message,
    });
  }
};
export const getFeeById = async (req, res) => {
  try {
    const { id } = req.params;

    const feedata = await Fee.findOne({
      $or: [{ _id: id }, { registrationId: id }],
    }).populate({
      path: "registrationId",
      select:
        "collegeName fatherName email mobile whatshapp paymentStatus studentName training technology education userid eduYear totalFee finalFee paidAmount dueAmount discount discountRemark branch",
      populate: [
        { path: "training", select: "name" },
        { path: "technology", select: "name" },
        { path: "education", select: "name" },
        { path: "collegeName", select: "name" },
        { path: "branch", select: "name location" },
      ],
    });
    if (!feedata)
      return res
        .status(404)
        .json({ success: false, message: "fee data not found" });
    return res
      .status(200)
      .json({ success: true, message: "feaching successfull", data: feedata });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Error featching fee data",
      error: error.message,
    });
  }
};
export const deleteFeeData = async (req, res) => {
  try {
    const { id } = req.params;

    // Check if record exists
    const feeData = await Fee.findById(id);
    if (!feeData) {
      return res.status(404).json({
        success: false,
        message: "Fee record not found",
      });
    }

    // Delete record
    await Fee.findByIdAndDelete(id);

    return res.status(200).json({
      success: true,
      message: "Fee record deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};

export const reminder = async (req, res) => {
  try {
    const { mobile, email, paymentLink, studentName, amount } = req.body;

    if (!mobile || !email || !paymentLink) {
      return res.status(400).json({
        success: false,
        message: "Mobile, email, and payment link are required"
      });
    }

    // Send reminder notifications
    try {
      await sendSmsFeeReminder(mobile, studentName, amount);
      await sendFeeReminderEmail(email, {
        studentName,
        amount,
        paymentLink,
      });
    } catch (error) {
      console.error("Reminder notification failed:", error);
    }

    res.status(200).json({
      success: true,
      message: "Payment reminder sent successfully"
    });
  } catch (error) {
    console.error("Reminder error:", error);
    res.status(500).json({
      success: false,
      message: "Error sending payment reminder",
      error: error.message
    });
  }
};

// Add edit payment endpoint
// PUBLIC: Search payment history by last 4 digits of enrollment number
export const getPaymentsByEnrollSuffix = async (req, res) => {
  try {
    const { digits } = req.params;

    if (!digits || !/^\d{4}$/.test(digits)) {
      return res.status(400).json({
        success: false,
        message: "Please provide exactly 4 digits of your enrollment number",
      });
    }

    // Find registrations whose userid ends with the given 4 digits
    const registrations = await Registration.find({
      userid: { $regex: `-${digits}$`, $options: "i" },
    })
      .select("studentName totalFee finalFee paidAmount dueAmount trainingFeeStatus")
      .populate("training", "name")
      .populate("technology", "name")
      .lean();

    if (!registrations || registrations.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No student found with these enrollment digits",
      });
    }

    // Fetch fees for all matched registrations
    const results = await Promise.all(
      registrations.map(async (reg) => {
        const fees = await Fee.find({
          registrationId: reg._id,
          status: { $ne: "rejected" },
        })
          .select("amount paymentType mode tnxStatus receiptNo paymentDate installmentNo remark finalFee totalFee paidAmount dueAmount")
          .sort({ paymentDate: 1 })
          .lean();

        return {
          student: reg,
          fees,
          summary: {
            totalFee: reg.finalFee || reg.totalFee,
            totalPaid: reg.paidAmount,
            totalDue: reg.dueAmount,
            paymentStatus: reg.trainingFeeStatus,
            paymentCount: fees.length,
          },
        };
      })
    );

    return res.status(200).json({
      success: true,
      data: results,
    });
  } catch (error) {
    console.error("getPaymentsByEnrollSuffix error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching payment records",
      error: error.message,
    });
  }
};

export const editPayment = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount } = req.body;
    
    // Check if user is Super Admin
    if (req.user.role !== 'Super Admin') {
      return res.status(403).json({
        success: false,
        message: 'Only Super Admin can edit payments'
      });
    }
    
    // Validate amount
    const numericAmount = Number(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be a valid positive number'
      });
    }
    
    // Find the fee record
    const feeRecord = await Fee.findById(id);
    if (!feeRecord) {
      return res.status(404).json({
        success: false,
        message: 'Payment record not found'
      });
    }
    
    // Get registration record
    const registration = await Registration.findById(feeRecord.registrationId);
    if (!registration) {
      return res.status(404).json({
        success: false,
        message: 'Registration not found'
      });
    }
    
    // Calculate the difference
    const oldAmount = Number(feeRecord.amount);
    const difference = numericAmount - oldAmount;
    
    // Update fee record
    feeRecord.amount = numericAmount;
    await feeRecord.save();
    
    // Update registration amounts if payment was accepted
    if (feeRecord.status === 'accepted') {
      await syncRegistrationFees(registration._id);
      if (registration.dueAmount === 0) {
        feeRecord.tnxStatus = 'full paid';
      } else if (registration.paidAmount > 0) {
        feeRecord.tnxStatus = 'paid';
      }
      await feeRecord.save();
    }
    
    res.status(200).json({
      success: true,
      message: 'Payment amount updated successfully',
      data: feeRecord
    });
    
  } catch (error) {
    console.error('Edit payment error:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating payment amount',
      error: error.message
    });
  }
};

// SuperAdmin Payment Method & QR Code Analysis Report
export const getPaymentAnalysisReport = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      datePreset,
      mode,
      qrcode,
      status = "accepted",
      branch,
      search,
      page = 1,
      limit = 25,
    } = req.query;

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.max(parseInt(limit, 10) || 25, 1);
    const skip = (pageNum - 1) * limitNum;

    // Build Date Filter
    let dateFilter = null;
    const now = new Date();

    if (datePreset) {
      if (datePreset === "today") {
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (datePreset === "yesterday") {
        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        const start = new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 0, 0, 0, 0);
        const end = new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate(), 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (datePreset === "this_week") {
        const day = now.getDay();
        const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday start
        const start = new Date(now.getFullYear(), now.getMonth(), diff, 0, 0, 0, 0);
        const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (datePreset === "this_month") {
        const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (datePreset === "last_month") {
        const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
        const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
        dateFilter = { $gte: start, $lte: end };
      } else if (datePreset === "all") {
        dateFilter = null;
      }
    } else if (startDate || endDate) {
      dateFilter = {};
      if (startDate) {
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        dateFilter.$gte = start;
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        dateFilter.$lte = end;
      }
    }

    // Base match query using array of conditions for safe merging
    const andConditions = [];

    if (status && status !== "all") {
      andConditions.push({ status });
    }

    if (dateFilter) {
      andConditions.push({
        $or: [
          { paymentDate: dateFilter },
          { paymentDate: { $exists: false }, createdAt: dateFilter },
        ],
      });
    }

    // Branch filter handling
    if (branch && branch !== "all") {
      const branchRegs = await Registration.find({ branch }).select("_id");
      const regIds = branchRegs.map((r) => r._id);
      andConditions.push({ registrationId: { $in: regIds } });
    }

    const baseMatch = andConditions.length > 0 ? { $and: andConditions } : {};

    // 1. Mode-wise Aggregation
    const modeAgg = await Fee.aggregate([
      { $match: baseMatch },
      {
        $group: {
          _id: "$mode",
          totalAmount: { $sum: "$amount" },
          totalCount: { $sum: 1 },
        },
      },
    ]);

    // Known standard modes definition
    const knownModes = [
      { key: "cash", label: "Cash", color: "#10B981" },
      { key: "upi_qr", label: "UPI QR Code", color: "#6366F1" },
      { key: "online", label: "Online / Gateway", color: "#3B82F6" },
      { key: "payment_link", label: "Payment Link", color: "#8B5CF6" },
      { key: "pos", label: "POS / Card Machine", color: "#EC4899" },
      { key: "emi", label: "EMI", color: "#F59E0B" },
    ];

    let grandTotalAmount = 0;
    let grandTotalCount = 0;
    const modeMap = {};

    modeAgg.forEach((item) => {
      const modeKey = item._id || "other";
      modeMap[modeKey] = {
        amount: item.totalAmount || 0,
        count: item.totalCount || 0,
      };
      grandTotalAmount += item.totalAmount || 0;
      grandTotalCount += item.totalCount || 0;
    });

    const modeBreakdown = knownModes.map((m) => {
      const data = modeMap[m.key] || { amount: 0, count: 0 };
      const percentage = grandTotalAmount > 0 ? ((data.amount / grandTotalAmount) * 100).toFixed(1) : 0;
      return {
        mode: m.key,
        label: m.label,
        color: m.color,
        amount: data.amount,
        count: data.count,
        percentage: Number(percentage),
      };
    });

    // Check if any other unlisted modes exist
    Object.keys(modeMap).forEach((k) => {
      if (!knownModes.some((m) => m.key === k)) {
        const data = modeMap[k];
        const percentage = grandTotalAmount > 0 ? ((data.amount / grandTotalAmount) * 100).toFixed(1) : 0;
        modeBreakdown.push({
          mode: k,
          label: k ? k.toUpperCase() : "Other",
          color: "#64748B",
          amount: data.amount,
          count: data.count,
          percentage: Number(percentage),
        });
      }
    });

    // 2. QR Code-wise Aggregation
    const qrConditions = [...andConditions, { mode: "upi_qr" }];
    const qrMatch = { $and: qrConditions };

    const qrAgg = await Fee.aggregate([
      { $match: qrMatch },
      {
        $group: {
          _id: "$qrcode",
          totalAmount: { $sum: "$amount" },
          totalCount: { $sum: 1 },
          lastPaymentDate: { $max: "$paymentDate" },
        },
      },
    ]);

    const qrMap = {};
    let totalQrCollection = 0;
    let totalQrCount = 0;

    qrAgg.forEach((item) => {
      const key = item._id ? item._id.toString() : "unassigned";
      qrMap[key] = {
        amount: item.totalAmount || 0,
        count: item.totalCount || 0,
        lastPaymentDate: item.lastPaymentDate,
      };
      totalQrCollection += item.totalAmount || 0;
      totalQrCount += item.totalCount || 0;
    });

    // Fetch all registered QR Codes
    const allQrCodes = await QrCode.find().sort({ createdAt: -1 });

    const qrBreakdown = allQrCodes.map((qr) => {
      const qrIdStr = qr._id.toString();
      const qrStats = qrMap[qrIdStr] || { amount: 0, count: 0, lastPaymentDate: null };
      const shareOfQr = totalQrCollection > 0 ? ((qrStats.amount / totalQrCollection) * 100).toFixed(1) : 0;
      const shareOfTotal = grandTotalAmount > 0 ? ((qrStats.amount / grandTotalAmount) * 100).toFixed(1) : 0;

      return {
        _id: qr._id,
        name: qr.name,
        upi: qr.upi,
        bankName: qr.bankName,
        isActive: qr.isActive,
        image: qr.image,
        totalAmount: qrStats.amount,
        totalCount: qrStats.count,
        shareOfQr: Number(shareOfQr),
        shareOfTotal: Number(shareOfTotal),
        lastPaymentDate: qrStats.lastPaymentDate,
      };
    });

    // If there are unassigned UPI payments
    if (qrMap["unassigned"]) {
      const unassigned = qrMap["unassigned"];
      const shareOfQr = totalQrCollection > 0 ? ((unassigned.amount / totalQrCollection) * 100).toFixed(1) : 0;
      const shareOfTotal = grandTotalAmount > 0 ? ((unassigned.amount / grandTotalAmount) * 100).toFixed(1) : 0;

      qrBreakdown.push({
        _id: "unassigned",
        name: "Unassigned / Direct QR",
        upi: "N/A",
        bankName: "Unspecified",
        isActive: false,
        image: null,
        totalAmount: unassigned.amount,
        totalCount: unassigned.count,
        shareOfQr: Number(shareOfQr),
        shareOfTotal: Number(shareOfTotal),
        lastPaymentDate: unassigned.lastPaymentDate,
      });
    }

    // 3. Drill-down Transactions (Filtered & Paginated)
    const drillConditions = [...andConditions];

    if (mode && mode !== "all") {
      drillConditions.push({ mode });
    }

    if (qrcode && qrcode !== "all") {
      if (qrcode === "unassigned") {
        drillConditions.push({ qrcode: null, mode: "upi_qr" });
      } else {
        drillConditions.push({ qrcode: new mongoose.Types.ObjectId(qrcode) });
      }
    }

    // Handle Search filter on student details or transaction/receipt IDs
    if (search && search.trim() !== "") {
      const searchRegex = new RegExp(search.trim(), "i");
      const matchedStudents = await Registration.find({
        $or: [
          { studentName: searchRegex },
          { userid: searchRegex },
          { mobile: searchRegex },
          { email: searchRegex },
        ],
      }).select("_id");

      const studentIds = matchedStudents.map((s) => s._id);

      drillConditions.push({
        $or: [
          { registrationId: { $in: studentIds } },
          { receiptNo: searchRegex },
          { tnxId: searchRegex },
          { remark: searchRegex },
        ],
      });
    }

    const drillMatch = drillConditions.length > 0 ? { $and: drillConditions } : {};

    const [transactions, totalDrillRecords] = await Promise.all([
      Fee.find(drillMatch)
        .populate({
          path: "registrationId",
          select: "studentName userid mobile email branch technology",
          populate: [
            { path: "branch", select: "name" },
            { path: "technology", select: "name" },
          ],
        })
        .populate("qrcode", "name upi bankName image isActive")
        .populate("verifiedBy", "name")
        .populate("paidBy", "name")
        .populate("hrName", "name")
        .sort({ paymentDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limitNum),
      Fee.countDocuments(drillMatch),
    ]);

    // Summary statistics
    const stats = {
      grandTotalAmount,
      grandTotalCount,
      totalQrCollection,
      totalQrCount,
      cashAmount: modeMap["cash"]?.amount || 0,
      cashCount: modeMap["cash"]?.count || 0,
      onlineAmount: (modeMap["online"]?.amount || 0) + (modeMap["payment_link"]?.amount || 0),
      onlineCount: (modeMap["online"]?.count || 0) + (modeMap["payment_link"]?.count || 0),
      posAmount: modeMap["pos"]?.amount || 0,
      posCount: modeMap["pos"]?.count || 0,
      emiAmount: modeMap["emi"]?.amount || 0,
      emiCount: modeMap["emi"]?.count || 0,
    };

    res.status(200).json({
      success: true,
      stats,
      modeBreakdown,
      qrBreakdown,
      transactions,
      pagination: {
        total: totalDrillRecords,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(totalDrillRecords / limitNum),
      },
    });
  } catch (error) {
    console.error("Payment analysis report error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to generate payment analysis report",
      error: error.message,
    });
  }
};

// 💵 Super Admin & Admin - Cash Collection & Analysis Report
export const getCashReportAnalysis = async (req, res) => {
  try {
    const {
      datePreset = "this_month",
      startDate,
      endDate,
      branch,
      status = "accepted",
      search,
      selectedDate,
      selectedBranch,
      selectedTraining,
      selectedHr,
      selectedMinAmount,
      hrName,
      training,
      month,
      minAmount,
      page = 1,
      limit = 25,
    } = req.query;

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 25;
    const skip = (pageNum - 1) * limitNum;

    const andConditions = [{ mode: "cash" }];

    // Status filter
    if (status && status !== "all") {
      andConditions.push({ status });
    }

    // Min Amount filter (e.g. 4500)
    if (minAmount && Number(minAmount) > 0) {
      andConditions.push({ amount: { $gte: Number(minAmount) } });
    }

    // Month filter (YYYY-MM)
    if (month && month !== "all" && month !== "All") {
      const [yStr, mStr] = month.split("-");
      if (yStr && mStr) {
        const mStart = new Date(parseInt(yStr), parseInt(mStr) - 1, 1, 0, 0, 0, 0);
        const mEnd = new Date(parseInt(yStr), parseInt(mStr), 0, 23, 59, 59, 999);
        andConditions.push({ paymentDate: { $gte: mStart, $lte: mEnd } });
      }
    } else {
      // Date range filter
      const now = new Date();
      let start, end;

      if (datePreset === "today") {
        start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      } else if (datePreset === "yesterday") {
        const y = new Date();
        y.setDate(y.getDate() - 1);
        start = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 0, 0, 0, 0);
        end = new Date(y.getFullYear(), y.getMonth(), y.getDate(), 23, 59, 59, 999);
      } else if (datePreset === "this_week") {
        const dayOfWeek = now.getDay(); // 0 is Sunday
        const firstDay = new Date(now);
        firstDay.setDate(now.getDate() - dayOfWeek);
        start = new Date(firstDay.getFullYear(), firstDay.getMonth(), firstDay.getDate(), 0, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      } else if (datePreset === "this_month") {
        start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      } else if (datePreset === "last_month") {
        start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
        end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
      } else if (datePreset === "custom") {
        if (startDate) start = new Date(startDate);
        if (endDate) {
          end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
        }
      }

      if (start && end) {
        andConditions.push({ paymentDate: { $gte: start, $lte: end } });
      }
    }

    // Filter by Branch (main filter)
    if (branch && branch !== "all" && branch !== "All") {
      const branchRegs = await Registration.find({ branch }).select("_id");
      const regIds = branchRegs.map((r) => r._id);
      andConditions.push({ registrationId: { $in: regIds } });
    }

    // Filter by Training
    if (training && training !== "all" && training !== "All") {
      const trainingRegs = await Registration.find({ training }).select("_id");
      const regIds = trainingRegs.map((r) => r._id);
      andConditions.push({ registrationId: { $in: regIds } });
    }

    // Filter by HR
    if (hrName && hrName !== "all" && hrName !== "All") {
      andConditions.push({
        $or: [
          { hrName: new mongoose.Types.ObjectId(hrName) },
          { paidBy: new mongoose.Types.ObjectId(hrName) },
        ],
      });
    }

    const baseMatch = { $and: andConditions };

    // Fetch all branches
    const allBranches = await Branch.find().sort({ name: 1 });

    // Fetch all matching cash fees
    const feesWithReg = await Fee.find(baseMatch)
      .populate({
        path: "registrationId",
        select: "branch studentName userid mobile training hrName",
        populate: [
          { path: "branch", select: "name" },
          { path: "training", select: "name duration" },
          { path: "hrName", select: "name" },
        ],
      })
      .populate("verifiedBy", "name")
      .populate("paidBy", "name")
      .populate("hrName", "name")
      .sort({ paymentDate: -1 });

    let totalCashAmount = 0;
    let totalCashCount = feesWithReg.length;

    // Branch map
    const branchMap = {};
    allBranches.forEach((b) => {
      branchMap[b._id.toString()] = {
        _id: b._id.toString(),
        name: b.name,
        amount: 0,
        count: 0,
        lastPaymentDate: null,
      };
    });
    branchMap["unassigned"] = {
      _id: "unassigned",
      name: "Unassigned / Direct",
      amount: 0,
      count: 0,
      lastPaymentDate: null,
    };

    // Date map
    const dateMap = {};
    // Training map
    const trainingMap = {};
    // HR map
    const hrMap = {};

    let above4500Amount = 0;
    let above4500Count = 0;

    feesWithReg.forEach((fee) => {
      const amt = fee.amount || 0;
      totalCashAmount += amt;

      if (amt >= 4500) {
        above4500Amount += amt;
        above4500Count += 1;
      }

      // Branch Map
      const branchObj = fee.registrationId?.branch;
      const branchIdStr = branchObj?._id ? branchObj._id.toString() : "unassigned";

      if (!branchMap[branchIdStr]) {
        branchMap[branchIdStr] = {
          _id: branchIdStr,
          name: branchObj?.name || "Unassigned",
          amount: 0,
          count: 0,
          lastPaymentDate: null,
        };
      }
      branchMap[branchIdStr].amount += amt;
      branchMap[branchIdStr].count += 1;
      if (!branchMap[branchIdStr].lastPaymentDate || new Date(fee.paymentDate) > new Date(branchMap[branchIdStr].lastPaymentDate)) {
        branchMap[branchIdStr].lastPaymentDate = fee.paymentDate;
      }

      // Training Map
      const trainingObj = fee.registrationId?.training;
      const trainingIdStr = trainingObj?._id ? trainingObj._id.toString() : "unassigned";
      const trainingName = trainingObj?.name || "Other Training";

      if (!trainingMap[trainingIdStr]) {
        trainingMap[trainingIdStr] = {
          _id: trainingIdStr,
          name: trainingName,
          amount: 0,
          count: 0,
        };
      }
      trainingMap[trainingIdStr].amount += amt;
      trainingMap[trainingIdStr].count += 1;

      // HR Map
      const hrObj = fee.hrName || fee.paidBy || fee.registrationId?.hrName;
      const hrIdStr = hrObj?._id ? hrObj._id.toString() : "unassigned";
      const hrPersonName = hrObj?.name || "Direct / Admin";

      if (!hrMap[hrIdStr]) {
        hrMap[hrIdStr] = {
          _id: hrIdStr,
          name: hrPersonName,
          amount: 0,
          count: 0,
        };
      }
      hrMap[hrIdStr].amount += amt;
      hrMap[hrIdStr].count += 1;

      // Group by Date (YYYY-MM-DD in local time)
      const dateObj = fee.paymentDate ? new Date(fee.paymentDate) : new Date();
      const year = dateObj.getFullYear();
      const monthNum = String(dateObj.getMonth() + 1).padStart(2, "0");
      const day = String(dateObj.getDate()).padStart(2, "0");
      const dateStr = `${year}-${monthNum}-${day}`;

      if (!dateMap[dateStr]) {
        dateMap[dateStr] = {
          date: dateStr,
          totalAmount: 0,
          totalCount: 0,
          branchBreakdown: {},
        };
      }
      dateMap[dateStr].totalAmount += amt;
      dateMap[dateStr].totalCount += 1;

      const bName = branchObj?.name || "Unassigned";
      if (!dateMap[dateStr].branchBreakdown[bName]) {
        dateMap[dateStr].branchBreakdown[bName] = { amount: 0, count: 0 };
      }
      dateMap[dateStr].branchBreakdown[bName].amount += amt;
      dateMap[dateStr].branchBreakdown[bName].count += 1;
    });

    // Format Branch Breakdown
    const branchBreakdown = Object.values(branchMap)
      .filter((b) => b._id !== "unassigned" || b.count > 0)
      .map((b) => {
        const percentage = totalCashAmount > 0 ? ((b.amount / totalCashAmount) * 100).toFixed(1) : 0;
        return {
          ...b,
          percentage: Number(percentage),
        };
      })
      .sort((a, b) => b.amount - a.amount);

    // Format Training Breakdown
    const trainingBreakdown = Object.values(trainingMap)
      .filter((t) => t.count > 0)
      .map((t) => {
        const percentage = totalCashAmount > 0 ? ((t.amount / totalCashAmount) * 100).toFixed(1) : 0;
        return {
          ...t,
          percentage: Number(percentage),
        };
      })
      .sort((a, b) => b.count - a.count);

    // Format HR Breakdown
    const hrBreakdown = Object.values(hrMap)
      .filter((h) => h.count > 0)
      .map((h) => {
        const percentage = totalCashAmount > 0 ? ((h.amount / totalCashAmount) * 100).toFixed(1) : 0;
        return {
          ...h,
          percentage: Number(percentage),
        };
      })
      .sort((a, b) => b.amount - a.amount);

    // Format Date Breakdown
    const dateBreakdown = Object.values(dateMap)
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((d) => ({
        ...d,
        branchSummary: Object.entries(d.branchBreakdown).map(([bName, val]) => ({
          branchName: bName,
          amount: val.amount,
          count: val.count,
        })),
      }));

    // Today's cash stats
    const todayObj = new Date();
    const todayStr = `${todayObj.getFullYear()}-${String(todayObj.getMonth() + 1).padStart(2, "0")}-${String(todayObj.getDate()).padStart(2, "0")}`;
    const todayData = dateMap[todayStr] || { totalAmount: 0, totalCount: 0 };

    // Drill-down filtering
    const drillConditions = [...andConditions];

    if (selectedBranch && selectedBranch !== "all") {
      const branchRegs = await Registration.find({ branch: selectedBranch }).select("_id");
      const regIds = branchRegs.map((r) => r._id);
      drillConditions.push({ registrationId: { $in: regIds } });
    }

    if (selectedTraining && selectedTraining !== "all") {
      const trainingRegs = await Registration.find({ training: selectedTraining }).select("_id");
      const regIds = trainingRegs.map((r) => r._id);
      drillConditions.push({ registrationId: { $in: regIds } });
    }

    if (selectedHr && selectedHr !== "all") {
      drillConditions.push({
        $or: [
          { hrName: new mongoose.Types.ObjectId(selectedHr) },
          { paidBy: new mongoose.Types.ObjectId(selectedHr) },
        ],
      });
    }

    if (selectedMinAmount && Number(selectedMinAmount) > 0) {
      drillConditions.push({ amount: { $gte: Number(selectedMinAmount) } });
    }

    if (selectedDate && selectedDate !== "all") {
      const [yStr, mStr, dStr] = selectedDate.split("-");
      if (yStr && mStr && dStr) {
        const dStart = new Date(parseInt(yStr), parseInt(mStr) - 1, parseInt(dStr), 0, 0, 0, 0);
        const dEnd = new Date(parseInt(yStr), parseInt(mStr) - 1, parseInt(dStr), 23, 59, 59, 999);
        drillConditions.push({ paymentDate: { $gte: dStart, $lte: dEnd } });
      }
    }

    if (search && search.trim() !== "") {
      const searchRegex = new RegExp(search.trim(), "i");
      const matchedStudents = await Registration.find({
        $or: [
          { studentName: searchRegex },
          { userid: searchRegex },
          { mobile: searchRegex },
          { email: searchRegex },
        ],
      }).select("_id");

      const studentIds = matchedStudents.map((s) => s._id);

      drillConditions.push({
        $or: [
          { registrationId: { $in: studentIds } },
          { receiptNo: searchRegex },
          { tnxId: searchRegex },
          { remark: searchRegex },
        ],
      });
    }

    const drillMatch = { $and: drillConditions };

    const [transactions, totalDrillRecords] = await Promise.all([
      Fee.find(drillMatch)
        .populate({
          path: "registrationId",
          select: "studentName userid mobile email branch technology training",
          populate: [
            { path: "branch", select: "name" },
            { path: "technology", select: "name" },
            { path: "training", select: "name" },
          ],
        })
        .populate("verifiedBy", "name")
        .populate("paidBy", "name")
        .populate("hrName", "name")
        .sort({ paymentDate: -1, createdAt: -1 })
        .skip(skip)
        .limit(limitNum),
      Fee.countDocuments(drillMatch),
    ]);

    const stats = {
      totalCashAmount,
      totalCashCount,
      todayCashAmount: todayData.totalAmount,
      todayCashCount: todayData.totalCount,
      uniqueDaysCount: dateBreakdown.length,
      avgDailyCash: dateBreakdown.length > 0 ? Math.round(totalCashAmount / dateBreakdown.length) : 0,
      topBranch: branchBreakdown.length > 0 ? branchBreakdown[0].name : "N/A",
      above4500Amount,
      above4500Count,
    };

    res.status(200).json({
      success: true,
      stats,
      branchBreakdown,
      trainingBreakdown,
      hrBreakdown,
      dateBreakdown,
      transactions,
      pagination: {
        total: totalDrillRecords,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(totalDrillRecords / limitNum),
      },
    });
  } catch (error) {
    console.error("Cash report error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to generate cash analysis report",
      error: error.message,
    });
  }
};

// ─────────────────────────────────────────────
// PUBLIC API: Get student due fees by mobile / DCT ID
// GET /api/fee/student-due/:identifier
// ─────────────────────────────────────────────
export const getStudentDueFees = async (req, res) => {
  try {
    const identifier = (
      req.params.identifier ||
      req.query.identifier ||
      req.body?.identifier ||
      ""
    ).trim();

    if (!identifier) {
      return res.status(400).json({
        success: false,
        message: "Mobile number ya DCT ID required hai.",
      });
    }

    const student = await Registration.findOne({
      $or: [{ mobile: identifier }, { userid: identifier.toUpperCase() }],
      status: { $ne: "rejected" },
    }).select("userid studentName dueAmount finalFee paidAmount trainingFeeStatus");

    if (!student) {
      return res.status(200).json({
        success: false,
        message: "Student not found.",
      });
    }

    return res.status(200).json({
      success: true,
      dctId: student.userid,
      name: student.studentName,
      dueAmount: student.dueAmount || 0,
      feeStatus: student.trainingFeeStatus || "pending",
    });
  } catch (error) {
    console.error("getStudentDueFees error:", error);
    return res.status(500).json({ success: false, message: "Server error." });
  }
};

// ─────────────────────────────────────────────
// PUBLIC API: External Payment Capture
// POST /api/fee/external-payment
// Body: { identifier, amount, mode?, tnxId?, remark? }
// ─────────────────────────────────────────────
export const externalPaymentCapture = async (req, res) => {
  try {
    const {
      identifier,
      amount,
      mode = "cash",
      tnxId,
      remark = "",
    } = req.body || {};

    if (!identifier || !amount) {
      return res.status(400).json({
        success: false,
        message: "identifier (mobile/DCT ID) aur amount required hai.",
      });
    }

    const parsedAmount = Number(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ success: false, message: "Invalid amount." });
    }

    // Find student
    const student = await Registration.findOne({
      $or: [
        { mobile: String(identifier).trim() },
        { userid: String(identifier).trim().toUpperCase() },
      ],
      status: { $ne: "rejected" },
    });

    if (!student) {
      return res.status(200).json({ success: false, message: "Student not found." });
    }

    const dueAmount = student.dueAmount || 0;
    if (parsedAmount > dueAmount) {
      return res.status(400).json({
        success: false,
        message: `Amount (${parsedAmount}) due se zyada hai. Due: ${dueAmount}`,
      });
    }

    // Determine payment status
    const isCashOrPos = ["cash", "pos"].includes(mode);
    const finalTnxId = tnxId || `EXT-CASH-${Date.now()}`;
    const status = isCashOrPos ? "accepted" : "new";
    const tnxStatus = isCashOrPos ? "paid" : "pending";

    if (!isCashOrPos && !tnxId) {
      return res.status(400).json({
        success: false,
        message: "UPI/online mode ke liye tnxId required hai.",
      });
    }

    // Create Fee record
    const feeRecord = new Fee({
      registrationId: student._id,
      amount: parsedAmount,
      paymentType: "installment",
      mode,
      tnxId: finalTnxId,
      tnxStatus,
      status,
      remark: remark || "External API payment",
    });
    await feeRecord.save();

    // Sync fees if accepted
    if (status === "accepted") {
      await syncRegistrationFees(student._id);
    }

    // Fetch updated student
    const updated = await Registration.findById(student._id).select(
      "dueAmount paidAmount userid studentName"
    );

    return res.status(200).json({
      success: true,
      message: status === "accepted"
        ? "Payment record ho gayi aur ERP me show ho rahi hai."
        : "Payment submitted. Admin verification pending.",
      receiptNo: feeRecord.receiptNo || null,
      dctId: updated.userid,
      name: updated.studentName,
      amountPaid: parsedAmount,
      newDueAmount: updated.dueAmount || 0,
      paymentStatus: status,
    });
  } catch (error) {
    console.error("externalPaymentCapture error:", error);
    return res.status(500).json({ success: false, message: "Server error.", error: error.message });
  }
};

// ─────────────────────────────────────────────
// PUBLIC API: Create Razorpay Order (No JWT Auth)
// POST /api/fee/create-razorpay-order
// Body: { identifier, amount }
// ─────────────────────────────────────────────
export const createPublicRazorpayOrder = async (req, res) => {
  try {
    const { identifier, amount } = req.body || {};

    if (!identifier || !amount) {
      return res.status(400).json({
        success: false,
        message: "identifier (mobile/DCT ID) aur amount required hai.",
      });
    }

    const parsedAmount = Number(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid amount.",
      });
    }

    if (!razorpay) {
      return res.status(500).json({
        success: false,
        message: "Razorpay gateway configured nahi hai.",
      });
    }

    const cleanId = String(identifier).trim();
    const student = await Registration.findOne({
      $or: [{ mobile: cleanId }, { userid: cleanId.toUpperCase() }],
      status: { $ne: "rejected" },
      isCancelled: { $ne: true },
    }).select("userid studentName dueAmount");

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found.",
      });
    }

    const dueAmount = student.dueAmount || 0;
    if (parsedAmount > dueAmount) {
      return res.status(400).json({
        success: false,
        message: `Amount (${parsedAmount}) due se zyada hai. Due: ${dueAmount}`,
      });
    }

    const order = await razorpay.orders.create({
      amount: Math.round(parsedAmount * 100),
      currency: "INR",
      receipt: `EXT-${Date.now()}`,
      notes: {
        registrationId: student._id.toString(),
        userid: student.userid,
        source: "external_website",
      },
    });

    return res.status(200).json({
      success: true,
      orderId: order.id,
      razorpayKey: process.env.RAZORPAY_KEY_ID,
      amount: parsedAmount,
      currency: order.currency || "INR",
      name: student.studentName,
      dctId: student.userid,
    });
  } catch (error) {
    console.error("createPublicRazorpayOrder error:", error);
    return res.status(500).json({
      success: false,
      message: "Razorpay order create karne me error aayi.",
      error: error.message,
    });
  }
};

// ─────────────────────────────────────────────
// PUBLIC API: Verify Razorpay Payment & Record in ERP (No JWT Auth)
// POST /api/fee/verify-razorpay-payment
// Body: { identifier, amount, razorpay_order_id, razorpay_payment_id, razorpay_signature }
// ─────────────────────────────────────────────
export const verifyPublicRazorpayPayment = async (req, res) => {
  try {
    const {
      identifier,
      amount,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      remark,
    } = req.body || {};

    if (
      !identifier ||
      !amount ||
      !razorpay_order_id ||
      !razorpay_payment_id ||
      !razorpay_signature
    ) {
      return res.status(400).json({
        success: false,
        message:
          "identifier, amount, razorpay_order_id, razorpay_payment_id aur razorpay_signature required hain.",
      });
    }

    const parsedAmount = Number(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid amount.",
      });
    }

    if (!process.env.RAZORPAY_KEY_SECRET) {
      return res.status(500).json({
        success: false,
        message: "Razorpay secret configured nahi hai.",
      });
    }

    // Verify Razorpay signature
    const body = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: "Invalid Razorpay signature.",
      });
    }

    const cleanId = String(identifier).trim();
    const student = await Registration.findOne({
      $or: [{ mobile: cleanId }, { userid: cleanId.toUpperCase() }],
      status: { $ne: "rejected" },
      isCancelled: { $ne: true },
    });

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found.",
      });
    }

    // Idempotency: prevent duplicate entry if already recorded
    const existingFee = await Fee.findOne({ tnxId: razorpay_payment_id });
    if (existingFee) {
      return res.status(200).json({
        success: true,
        message: "Payment already verified and recorded in ERP.",
        receiptNo: existingFee.receiptNo || null,
        dctId: student.userid,
        name: student.studentName,
        amountPaid: existingFee.amount,
        newDueAmount: student.dueAmount || 0,
        paymentStatus: existingFee.status,
      });
    }

    const newPaid = (student.paidAmount || 0) + parsedAmount;
    const newDue = Math.max((student.dueAmount || 0) - parsedAmount, 0);

    const feeRecord = new Fee({
      registrationId: student._id,
      totalFee: student.totalFee || student.finalFee || parsedAmount,
      discount: student.discount || 0,
      finalFee: student.finalFee || student.totalFee || parsedAmount,
      paidAmount: newPaid,
      dueAmount: newDue,
      amount: parsedAmount,
      paymentType: newDue === 0 ? "full" : "installment",
      mode: "online",
      tnxId: razorpay_payment_id,
      tnxStatus: newDue === 0 ? "full paid" : "paid",
      status: "accepted",
      paymentStatus: "success",
      isFullPaid: newDue === 0,
      remark: remark || `Online Razorpay Payment (Order: ${razorpay_order_id})`,
    });

    await feeRecord.save();
    await syncRegistrationFees(student._id);

    const updated = await Registration.findById(student._id).select(
      "dueAmount paidAmount userid studentName"
    );

    return res.status(200).json({
      success: true,
      message: "Payment verified and recorded successfully in ERP.",
      receiptNo: feeRecord.receiptNo || null,
      dctId: updated.userid,
      name: updated.studentName,
      amountPaid: parsedAmount,
      newDueAmount: updated.dueAmount || 0,
      paymentStatus: "accepted",
    });
  } catch (error) {
    console.error("verifyPublicRazorpayPayment error:", error);
    return res.status(500).json({
      success: false,
      message: "Payment verify karne me error aayi.",
      error: error.message,
    });
  }
};