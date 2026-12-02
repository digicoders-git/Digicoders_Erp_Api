import Job from "../models/Job.js";
import Registration from "../models/regsitration.js";
import asyncHandler from "express-async-handler";
import admin from "../config/firebase.js";
import FcmToken from "../models/FcmToken.js";
import Notification from "../models/Notification.js";

// Helper: Send FCM push notification + save Notification record for job alerts
const notifyStudentsAboutJob = async ({ job, studentIds = null, sentBy }) => {
  try {
    if (!job || job.status !== "active") return;

    const companyName = job.company?.name || "";
    const title = `New Job Opening: ${job.title}`;
    const body = `${companyName ? companyName + " • " : ""}${job.location || "Check details"}${job.salary ? ` (${job.salary})` : ""}`;

    let notification = null;
    if (sentBy) {
      notification = new Notification({
        title,
        body,
        targetType: "students",
        sentBy,
        status: "sending",
      });
      await notification.save();
    }

    const tokenQuery = { isActive: true, userType: "student" };
    if (Array.isArray(studentIds) && studentIds.length > 0) {
      tokenQuery.userId = { $in: studentIds };
    }

    const fcmTokens = await FcmToken.find(tokenQuery).select("token");
    const tokens = [...new Set(fcmTokens.map((t) => t.token).filter(Boolean))];

    if (tokens.length === 0) {
      if (notification) {
        notification.status = "completed";
        notification.sentCount = 0;
        await notification.save();
      }
      return;
    }

    const studentPortalUrl = "https://student.thedigicoders.com/interviews";
    const batchSize = 500;
    let totalSent = 0;
    let totalFailed = 0;
    const invalidTokens = [];

    for (let i = 0; i < tokens.length; i += batchSize) {
      const batch = tokens.slice(i, i + batchSize);
      const message = {
        notification: { title, body },
        webpush: {
          fcm_options: { link: studentPortalUrl },
          notification: {
            icon: "/img/digicoders.jpeg",
            badge: "/img/digicoders.jpeg",
            click_action: studentPortalUrl,
          },
        },
        tokens: batch,
      };

      const response = await admin.messaging().sendEachForMulticast(message);
      totalSent += response.successCount;
      totalFailed += response.failureCount;

      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          const code = resp.error?.code;
          if (
            code === "messaging/invalid-registration-token" ||
            code === "messaging/registration-token-not-registered"
          ) {
            invalidTokens.push(batch[idx]);
          }
        }
      });
    }

    if (invalidTokens.length > 0) {
      await FcmToken.updateMany(
        { token: { $in: invalidTokens } },
        { isActive: false }
      );
    }

    if (notification) {
      notification.status = "completed";
      notification.sentCount = totalSent;
      notification.failedCount = totalFailed;
      await notification.save();
    }
  } catch (err) {
    console.error("Job notification error (non-fatal):", err.message);
  }
};

// @desc    Get all jobs
// @route   GET /api/jobs
// @access  Private
// const getJobs = asyncHandler(async (req, res) => {
//   const page = parseInt(req.query.page) || 1;
//   const limit = parseInt(req.query.limit) || 10;
//   const search = req.query.search || "";
//   const jobType = req.query.jobType || "";
//   const status = req.query.status || "active";
//   const company = req.query.company || "";

//   // Build filter object
//   let filters = {};
//   if (status) filters.status = status;
//   if (jobType) filters.jobType = jobType;
//   if (company) filters.company = company;

//   if (search) {
//     filters.$or = [
//       { title: { $regex: search, $options: "i" } },
//       { description: { $regex: search, $options: "i" } },
//       { skills: { $in: [new RegExp(search, "i")] } },
//     ];
//   }
//   if (req.student) {
//     filters = { assignedStudents: req.student.id };
//   }

//   const jobs = await Job.getJobs(filters, page, limit);
//   const total = await Job.countDocuments(filters);


//   res.status(200).json({
//     success: true,
//     message: "Jobs fetched successfully",
//     data: jobs.map((job) => job.getDetails()),
//     pagination: {
//       page,
//       limit,
//       total,
//       pages: Math.ceil(total / limit),
//     },
//   });
// });
const getJobs = asyncHandler(async (req, res) => {
  const {
    search,
    jobType,
    company,
    location,
    salary,
    status = "active",
    sortBy = "createdAt",
    sortOrder = "desc",
    page = 1,
    limit = 10
  } = req.query;

  // Build filter object
  const filter = {};

  // Status filter (default to active)
  if (status && status !== "All") {
    filter.status = status;
  }

  // Job Type filter
  if (jobType && jobType !== "All") {
    filter.jobType = jobType;
  }

  // Company filter
  if (company && company !== "All") {
    filter.company = company;
  }

  // Location filter
  if (location && location !== "All") {
    filter.location = location;
  }

  // Salary filter (you might want to implement range filtering)
  if (salary && salary !== "All") {
    // This is a basic implementation - you might want to implement salary ranges
    filter.salary = { $regex: salary, $options: "i" };
  }

  // Search filter
  if (search) {
    filter.$or = [
      { title: { $regex: search, $options: "i" } },
      { description: { $regex: search, $options: "i" } },
      { location: { $regex: search, $options: "i" } },
      { requirements: { $regex: search, $options: "i" } },
      { skills: { $in: [new RegExp(search, "i")] } }
    ];
  }

  // If student is accessing, show jobs assigned to them OR open to all students (empty assignedStudents)
  if (req.student) {
    const studentId = req.student._id || req.student.id;
    const studentVisibility = {
      $or: [
        { assignedStudents: studentId },
        { assignedStudents: { $size: 0 } },
        { assignedStudents: { $exists: false } },
      ],
    };
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, studentVisibility];
      delete filter.$or;
    } else {
      filter.$or = studentVisibility.$or;
    }
  }

  // Sorting
  const sortOptions = {};
  const allowedSortFields = [
    "title", "jobType", "location", "salary", "status", "createdAt", "updatedAt", "applicationDeadline"
  ];

  // Validate sort field
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : "createdAt";
  sortOptions[sortField] = sortOrder === "asc" ? 1 : -1;

  // Calculate pagination
  const pageNumber = parseInt(page);
  const limitNumber = parseInt(limit);
  const skip = (pageNumber - 1) * limitNumber;

  // Get total count for pagination
  const total = await Job.countDocuments(filter);

  // Query with pagination
  const jobs = await Job.find(filter)
    .populate("company", "name email phone industry")
    .populate("assignedStudents", "studentName email mobile technology")
    .sort(sortOptions)
    .skip(skip)
    .limit(limitNumber);

  res.status(200).json({
    success: true,
    message: "Jobs fetched successfully",
    count: jobs.length,
    total,
    page: pageNumber,
    pages: Math.ceil(total / limitNumber),
    data: jobs.map((job) => job.getDetails()),
    pagination: {
      page: pageNumber,
      limit: limitNumber,
      total,
      pages: Math.ceil(total / limitNumber),
    },
  });
});
// @desc    Get all jobs for student
// @route   GET /api/jobs/for-student
// @access  Private
const getJobsForStu = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 10;
  const search = req.query.search || "";
  const jobType = req.query.jobType || "";
  const status = req.query.status || "active";
  const company = req.query.company || "";

  // Build filter object: assigned to this student OR open to all (empty assignedStudents)
  const studentId = req.student._id || req.student.id;
  const studentVisibility = {
    $or: [
      { assignedStudents: studentId },
      { assignedStudents: { $size: 0 } },
      { assignedStudents: { $exists: false } },
    ],
  };
  const filters = { ...studentVisibility };
  if (status) filters.status = status;
  if (jobType) filters.jobType = jobType;
  if (company) filters.company = company;

  if (search) {
    filters.$and = [
      studentVisibility,
      {
        $or: [
          { title: { $regex: search, $options: "i" } },
          { description: { $regex: search, $options: "i" } },
          { skills: { $in: [new RegExp(search, "i")] } },
        ],
      },
    ];
    delete filters.$or;
  }

  const jobs = await Job.getJobs(filters, page, limit);
  const total = await Job.countDocuments(filters);

  res.status(200).json({
    success: true,
    message: "Jobs fetched successfully",
    data: jobs.map((job) => job.getDetails()),
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
});

// @desc    Get single job
// @route   GET /api/jobs/:id
// @access  Private
const getJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id)
    .populate("company", "name email industry")
    .populate("assignedStudents")
    .populate("createdBy", "name email");

  if (!job) {
    res.status(404);
    throw new Error("Job not found");
  }

  res.status(200).json({
    success: true,
    message: "Job fetched successfully",
    data: job.getDetails(),
  });
});

// @desc    Create new job
// @route   POST /api/jobs
// @access  Private
const createJob = asyncHandler(async (req, res) => {
  const {
    title,
    description,
    company,
    jobType,
    location,
    salary,
    requirements,
    skills,
    applicationDeadline,
    status,
    vacancies,
    assignedStudents,
  } = req.body;

  // Create job
  const job = await Job.create({
    title,
    description,
    company,
    jobType,
    location,
    salary,
    requirements,
    skills: skills || [],
    applicationDeadline: applicationDeadline || null,
    status: status || "active",
    vacancies: vacancies || 1,
    assignedStudents: assignedStudents || [],
    createdBy: req.user._id,
  });

  // Populate the created job
  const populatedJob = await Job.findById(job._id)
    .populate("company", "name email industry")
    .populate("assignedStudents", "studentName email mobile technology")
    .populate("createdBy", "name email");

  // Send push notification in background (assigned students if specified, else all students)
  notifyStudentsAboutJob({
    job: populatedJob,
    studentIds: assignedStudents && assignedStudents.length > 0 ? assignedStudents : null,
    sentBy: req.user?._id,
  });

  res.status(201).json({
    success: true,
    message: "Job created successfully",
    data: populatedJob.getDetails(),
  });
});

// @desc    Update job
// @route   PUT /api/jobs/:id
// @access  Private
const updateJob = asyncHandler(async (req, res) => {
  let job = await Job.findById(req.params.id);

  if (!job) {
    res.status(404);
    throw new Error("Job not found");
  }

  job = await Job.findByIdAndUpdate(req.params.id, req.body, {
    new: true,
    runValidators: true,
  })
    .populate("company", "name email industry")
    .populate("assignedStudents", "studentName email mobile technology")
    .populate("createdBy", "name email");

  res.status(200).json({
    success: true,
    message: "Job updated successfully",
    data: job.getDetails(),
  });
});

// @desc    Delete job
// @route   DELETE /api/jobs/:id
// @access  Private
const deleteJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);

  if (!job) {
    res.status(404);
    throw new Error("Job not found");
  }

  await Job.findByIdAndDelete(req.params.id);

  res.status(200).json({
    success: true,
    message: "Job deleted successfully",
    data: {},
  });
});

// @desc    Toggle job status
// @route   PATCH /api/jobs/:id/status
// @access  Private
const toggleJobStatus = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);

  if (!job) {
    res.status(404);
    throw new Error("Job not found");
  }

  const newStatus = job.status === "active" ? "inactive" : "active";
  job.status = newStatus;
  await job.save();

  res.status(200).json({
    success: true,
    message: `Job ${newStatus === "active" ? "activated" : "deactivated"
      } successfully`,
    data: job.getDetails(),
  });
});

// @desc    Assign students to job
// @route   POST /api/jobs/:id/assign-students
// @access  Private
const assignStudentsToJob = asyncHandler(async (req, res) => {
  const { studentIds } = req.body;

  const job = await Job.findById(req.params.id);

  if (!job) {
    res.status(404);
    throw new Error("Job not found");
  }

  // Verify all students exist
  const students = await Registration.find({ _id: { $in: studentIds } });
  if (students.length !== studentIds.length) {
    res.status(400);
    throw new Error("One or more students not found");
  }

  // Add students to job (avoid duplicates)
  const existingIds = new Set(job.assignedStudents.map((id) => id.toString()));
  const newlyAddedIds = studentIds.filter((id) => !existingIds.has(id.toString()));
  const uniqueStudentIds = [...new Set([...existingIds, ...studentIds.map(String)])];
  job.assignedStudents = uniqueStudentIds;
  await job.save();

  // Populate the updated job
  const populatedJob = await Job.findById(job._id)
    .populate("company", "name email industry")
    .populate("assignedStudents", "studentName email mobile technology")
    .populate("createdBy", "name email");

  // Notify only newly assigned students
  if (newlyAddedIds.length > 0) {
    notifyStudentsAboutJob({
      job: populatedJob,
      studentIds: newlyAddedIds,
      sentBy: req.user?._id,
    });
  }

  res.status(200).json({
    success: true,
    message: "Students assigned to job successfully",
    data: populatedJob.getDetails(),
  });
});

// @desc    Remove student from job
// @route   DELETE /api/jobs/:id/remove-student/:studentId
// @access  Private
const removeStudentFromJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);

  if (!job) {
    res.status(404);
    throw new Error("Job not found");
  }

  // Remove student from job
  job.assignedStudents = job.assignedStudents.filter(
    (studentId) => studentId.toString() !== req.params.studentId
  );

  await job.save();

  // Populate the updated job
  const populatedJob = await Job.findById(job._id)
    .populate("company", "name email industry")
    .populate("assignedStudents", "studentName email mobile technology")
    .populate("createdBy", "name email");

  res.status(200).json({
    success: true,
    message: "Student removed from job successfully",
    data: populatedJob.getDetails(),
  });
});

// @desc    Get job statistics
// @route   GET /api/jobs/stats/overview
// @access  Private
const getJobStats = asyncHandler(async (req, res) => {
  const totalJobs = await Job.countDocuments();
  const activeJobs = await Job.countDocuments({ status: "active" });
  const jobsByType = await Job.aggregate([
    { $group: { _id: "$jobType", count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);

  res.status(200).json({
    success: true,
    message: "Job statistics fetched successfully",
    data: {
      totalJobs,
      activeJobs,
      inactiveJobs: totalJobs - activeJobs,
      jobsByType,
    },
  });
});

// @desc    Get all placed students
// @route   GET /api/jobs/placed-students
// @access  Private (Admin)
const getPlacedStudents = asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const search = req.query.search || "";
  const sessionYear = req.query.sessionYear || req.headers["x-session-year"] || "";

  let filter = {
    placementStatus: true,
    isCancelled: { $ne: true }
  };

  // Branch restriction if non Super Admin
  if (req.user && req.user.role !== "Super Admin" && req.user.branch) {
    filter.branch = req.user.branch;
  }

  // Session year filter
  if (sessionYear && sessionYear !== "All" && sessionYear !== "") {
    const yearInt = parseInt(sessionYear);
    if (!isNaN(yearInt)) {
      filter.createdAt = {
        $gte: new Date(`${yearInt}-01-01T00:00:00.000Z`),
        $lte: new Date(`${yearInt}-12-31T23:59:59.999Z`)
      };
    }
  }

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), "i");
    filter.$or = [
      { studentName: searchRegex },
      { mobile: searchRegex },
      { whatshapp: searchRegex },
      { email: searchRegex },
      { registrationId: searchRegex },
      { placeInCompany: searchRegex },
      { placementDesignation: searchRegex }
    ];
  }

  const total = await Registration.countDocuments(filter);
  const students = await Registration.find(filter)
    .populate("branch", "name")
    .populate("technology", "name")
    .populate("collegeName", "name")
    .populate("batch", "batchName")
    .populate("education", "name")
    .sort({ placedDate: -1, updatedAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit);

  res.status(200).json({
    success: true,
    message: "Placed students fetched successfully",
    data: students,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit)
    }
  });
});

// @desc    Search student minimal data for quick placement
// @route   GET /api/jobs/search-student-minimal
// @access  Private (Admin)
const searchStudentMinimal = asyncHandler(async (req, res) => {
  const { query, mobile } = req.query;
  const searchTerm = (mobile || query || "").trim();

  if (!searchTerm) {
    return res.status(400).json({
      success: false,
      message: "Please provide a mobile number or search term"
    });
  }

  const searchRegex = new RegExp(searchTerm, "i");
  const filter = {
    isCancelled: { $ne: true },
    $or: [
      { mobile: searchRegex },
      { whatshapp: searchRegex },
      { registrationId: searchRegex },
      { email: searchRegex }
    ]
  };

  if (req.user && req.user.role !== "Super Admin" && req.user.branch) {
    filter.branch = req.user.branch;
  }

  const students = await Registration.find(filter)
    .select("studentName mobile whatshapp email registrationId profilePhoto placeInCompany placementStatus placementPackage placementDesignation placedDate placementLocation placementRemark branch collegeName technology batch education")
    .populate("technology", "name")
    .populate("collegeName", "name")
    .populate("batch", "batchName")
    .populate("education", "name")
    .populate("branch", "name")
    .limit(10);

  res.status(200).json({
    success: true,
    data: students
  });
});

// @desc    Direct place student (mark or unmark placed)
// @route   POST /api/jobs/direct-place-student
// @access  Private (Admin)
const directPlaceStudent = asyncHandler(async (req, res) => {
  const {
    studentId,
    placementStatus = true,
    placeInCompany,
    placementPackage,
    placementDesignation,
    placedDate,
    placementLocation,
    placementRemark
  } = req.body;

  if (!studentId) {
    return res.status(400).json({
      success: false,
      message: "Student ID is required"
    });
  }

  const student = await Registration.findById(studentId);
  if (!student) {
    return res.status(404).json({
      success: false,
      message: "Student not found"
    });
  }

  // Update placement fields
  student.placementStatus = Boolean(placementStatus);
  if (placementStatus) {
    student.placeInCompany = placeInCompany || student.placeInCompany || "";
    student.placementPackage = placementPackage || student.placementPackage || "";
    student.placementDesignation = placementDesignation || student.placementDesignation || "";
    student.placedDate = placedDate ? new Date(placedDate) : (student.placedDate || new Date());
    student.placementLocation = placementLocation || student.placementLocation || "";
    student.placementRemark = placementRemark || student.placementRemark || "";
  } else {
    // If unplaced
    student.placementStatus = false;
  }

  await student.save();

  const populated = await Registration.findById(student._id)
    .populate("technology", "name")
    .populate("collegeName", "name")
    .populate("batch", "batchName")
    .populate("branch", "name");

  res.status(200).json({
    success: true,
    message: student.placementStatus
      ? `Student ${student.studentName} marked as placed in ${student.placeInCompany || 'Company'} successfully!`
      : `Student ${student.studentName} placement status removed.`,
    data: populated
  });
});

export {
  getJobs,
  getJob,
  getJobsForStu,
  createJob,
  updateJob,
  deleteJob,
  toggleJobStatus,
  assignStudentsToJob,
  removeStudentFromJob,
  getJobStats,
  getPlacedStudents,
  searchStudentMinimal,
  directPlaceStudent,
};
