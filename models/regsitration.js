import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
const registrationSchema = new mongoose.Schema(
  {
    userid: {
      type: String,
      unique: true,
    },
    mobile: {
      type: String,
      required: true,
      match: [/^\d{10}$/, "Please enter a valid 10-digit mobile number"],
    },
    whatshapp: {
      type: String,
      match: [/^\d{10}$/, "Please enter a valid 10-digit mobile number"],
    },
    studentName: {
      type: String,
      required: true,
      trim: true,
    },
    registrationType: {
      type: String,
      enum: ["Training", "Certificate Only", "Certificate + Project Report"],
      default: "Training"
    },
    training: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tranning",
      required: true,
    },
    technology: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Technology",
      required: true,
    },
    education: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Education",
      required: true,
    },
    eduYear: {
      type: String,
    },
    sessionYear: {
      type: String,
      default: () => String(new Date().getFullYear()),
    },
    fatherName: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Email ID is required"],
      lowercase: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        "Please enter a valid email",
      ],
    },
    alternateMobile: {
      type: String,
      match: [/^[6-9]\d{9}$/, "Please enter a valid alternate mobile number"],
    },
    joiningData: {
      type: Date,
      default: null,
    },
    isJoin: {
      type: Boolean,
      default: false,
    },
    dateOfBirth: {
      type: Date,
      default: null,
    },
    gender: {
      type: String,
      enum: ["male", "female", "other"],
    },
    address: {
      type: String,
    },
    district: {
      type: String,
    },
    pincode: {
      type: String,
    },
    guardianMobile: {
      type: String,
      match: [/^[6-9]\d{9}$/, "Please enter a valid alternate mobile number"],
    },
    guardianMobileVerification: {
      type: Boolean,
      default: false,
    },
    guardianRelation: {
      type: String,
    },
    higherEducation: {
      type: String,
    },
    lastQualification: {
      type: String,
    },
    idCardIssued: {
      type: Boolean,
      default: false,
    },
    certificateIssued: {
      type: Boolean,
      default: false,
    },
    hardForm: {
      type: Boolean,
      default: false,
    },
    aadharCardUploded: {
      type: Boolean,
      default: false,
    },
    tSartIssued: {
      type: Boolean,
      default: false,
    },
    isJobNeed: {
      type: Boolean,
      default: false,
    },
    placementStatus: {
      type: Boolean,
      default: false,
    },
    cvUploded: {
      type: Boolean,
      default: false,
    },
    cv: { url: { type: String }, public_id: { type: String } },
    placeInCompany: { type: String },
    placementPackage: { type: String },
    placementDesignation: { type: String },
    placedDate: { type: Date },
    placementLocation: { type: String },
    placementRemark: { type: String },
    interviewInCompanines: [{ type: String }],
    aadharCard: { url: { type: String }, public_id: { type: String } },
    photoSummited: {
      type: Boolean,
      default: false,
    },
    profilePhoto: { url: { type: String }, public_id: { type: String } },
    isNocAllowed: {
      type: Boolean,
      default: false,
    },
    isTalentHunt: {
      type: Boolean,
      default: false,
    },

    hrName: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Hr",
    },
    branch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Branch",
    },
    batch: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Batch",
      },
    ],
    tag: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tag",
    },

    collegeName: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
    },
    totalFee: { type: Number, required: true },
    discount: { type: Number},
    discountRemark: { type: String },
    finalFee: { type: Number, required: true },
    amount: { type: Number, min: 500 },
    paidAmount: { type: Number, default: 0 },
    dueAmount: { type: Number, default: 0 },
    nextDueDate: { type: Date },
    dueRemark: { type: String },
    paymentType: {
      type: String,
      enum: ["registration", "full", "installment"],
      default: "registration",
      required: true,
    },
    paymentMethod: { type: String, enum: ["cash", "upi_qr", "pos", "payment_link", "online", "emi"] },
    password: {
      type: String,
      // required: true,
      minlength: 6,
    },
    qrcode: { type: mongoose.Schema.Types.ObjectId, ref: "QrCode" },
    remark: {
      type: String,
    },

    tnxId: {
      type: String,
      unique: true,
      sparse: true,
      required: function () {
        return ["upi_qr", "pos", "payment_link"].includes(this.paymentMethod);
      },
    },
    registeredBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    referenceId: {
      type: String,
      sparse: true,
    },
    verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

    trainingFeeStatus: {
      type: String,
      enum: ["pending", "partial", "full paid"],
      default: "pending",
    },
    tnxStatus: {
      type: String,
      enum: ["pending", "paid", "failed", "full paid"],
      default: "pending",
    },

    txnDateTime: {
      type: Date,
      default: Date.now,
    },
    status: {
      type: String,
      enum: ["new", "accepted", "rejected", "pending"],
      default: "new",
    },
    // acceptStatus: {
    //   type: String,
    //   enum: ["pending", "accepted", "rejected"],
    //   default: "pending",
    // },
    otp: String,
    otpExpire: Date,
    image: {
      type: String, // URL or file path
      default: null,
    },
    isStatus: {
      type: Boolean,
      default: true,
    },
    isLogin: {
      type: Boolean,
      default: false,
    },
    isPasswordSet: {
      type: Boolean,
      default: false,
    },
    loginAt: {
      type: Date,
      default: null,
    },
    logoutAt: {
      type: Date,
      default: null,
    },
    currentSessionToken: {
      type: String,
      default: null,
    },
    lastLoginDevice: {
      userAgent: { type: String },
      ip: { type: String },
      loginTime: { type: Date }
    },
    paymentLink: String,
    referralCode: {
      type: String,
      trim: true,
      uppercase: true
    },
    referredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Registration"
    },
    isCancelled: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true, // Automatically adds createdAt and updatedAt
  }
);

// // Pre-save middleware to hash password
// registrationSchema.pre("save", async function (next) {
//   if (!this.isModified("password")) return next();
//   this.password = await bcrypt.hash(this.password, 12);
//   next();
// });

// // Method to compare password
// registrationSchema.methods.comparePassword = async function (
//   candidatePassword
// ) {
//   return await bcrypt.compare(candidatePassword, this.password);
// };

// Method to generate userid if not provided
// registrationSchema.pre("save", function (next) {
//   if (!this.userid) {
//     this.userid = `DCT-${new Date().getFullYear()}-${Math.floor(
//       Math.random() * 1000
//     )}`;
//   }
//   next();
// });
registrationSchema.pre("save", async function (next) {
  if (this.userid) return next();

  const year = this.sessionYear || new Date().getFullYear();

  // 🔍 is year ka last userid nikalo
  const lastRegistration = await this.constructor
    .findOne({ userid: new RegExp(`^DCT-${year}-`) })
    .sort({ createdAt: -1 })
    .select("userid");

  let nextNumber = 1;

  if (lastRegistration?.userid) {
    const lastNumber = parseInt(
      lastRegistration.userid.split("-")[2]
    );
    nextNumber = lastNumber + 1;
  }

  // 0001, 0002 format
  const serial = String(nextNumber).padStart(4, "0");

  this.userid = `DCT-${year}-${serial}`;

  next();
});

// Generate JWT token for student with session tracking
registrationSchema.methods.generateToken = function () {
  const tokenPayload = { 
    id: this._id, 
    email: this.email, 
    mobile: this.mobile,
    role: 'student',
    userid: this.userid,
    sessionId: Date.now() + Math.random() // Unique session identifier
  };
  
  // Use environment variable for token expiry, fallback to 30 days
  const expiresIn = process.env.JWT_EXPIRE || '30d';
  const token = jwt.sign(tokenPayload, process.env.JWT_SECRET, { expiresIn });
  
  // Store current session token hash for validation
  this.currentSessionToken = crypto.createHash('sha256').update(token).digest('hex');
  
  return token;
};

const Registration = mongoose.model("Registration", registrationSchema);

export default Registration;
