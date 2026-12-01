import fs from "fs";
import path from "path";
import Assignment from "../models/assignment.js";
import Submission from "../models/submission.js";
import Batch from "../models/batchs.js";
import Teacher from "../models/teachers.js";
import Registration from "../models/regsitration.js";
import { getBatchByStudentId } from "./batchController.js";

// Safely delete a locally uploaded file from /uploads
const deleteFile = async (publicId) => {
  if (!publicId) return;
  try {
    const cleanName = path.basename(publicId);
    const filePath = path.join(process.cwd(), "uploads", cleanName);
    if (fs.existsSync(filePath)) {
      await fs.promises.unlink(filePath);
    }
  } catch (err) {
    console.error("Failed to delete local file:", publicId, err.message);
  }
};

// Get all assignments
export const getAllAssignments = async (req, res) => {
  try {
    const loggedInUser = req.user;
    const sessionYear = req.headers["x-session-year"] || req.query.sessionYear;
    const filter = {};

    if (sessionYear && sessionYear !== "All" && sessionYear !== "") {
      const yearInt = parseInt(sessionYear, 10);
      if (!isNaN(yearInt)) {
        const start = new Date(`${yearInt}-01-01T00:00:00.000Z`);
        const end = new Date(`${yearInt}-12-31T23:59:59.999Z`);
        filter.createdAt = { $gte: start, $lte: end };
      }
    }

    if (loggedInUser && loggedInUser.role === "Employee") {
      // Find if this employee is also a teacher (by phone)
      const teacherDoc = await Teacher.findOne({ phone: loggedInUser.phone, isActive: true });
      if (teacherDoc) {
        // Get batches assigned to this teacher
        const teacherBatches = await Batch.find({ teacher: teacherDoc._id }).select("_id");
        const batchIds = teacherBatches.map(b => b._id);
        
        // Show assignments created by them or assigned to their batches
        filter.$or = [
          { createdBy: loggedInUser.id },
          { batches: { $in: batchIds } }
        ];
      }
    }

    const assignments = await Assignment.find(filter)
      .populate("batches", "batchName")
      .populate({
        path: "submissions",
        populate: [
          { path: "student", select: "studentName email" },
          { path: "batch", select: "batchName" },
        ],
      })
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      assignments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Get assignment by ID
export const getAssignmentById = async (req, res) => {
  try {
    const assignment = await Assignment.findById(req.params.id)
      .populate("batches", "batchName")
      .populate({
        path: "submissions",
        populate: [
          { path: "student", select: "studentName email" },
          { path: "batch", select: "batchName" },
        ],
      });

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Assignment not found",
      });
    }

    // If Employee is a teacher, verify they own this or it belongs to one of their batches
    if (req.user && req.user.role === "Employee") {
      const teacherDoc = await Teacher.findOne({ phone: req.user.phone, isActive: true });
      if (teacherDoc) {
        const teacherBatches = await Batch.find({ teacher: teacherDoc._id }).select("_id");
        const batchIds = teacherBatches.map(b => b._id.toString());
        
        const isCreator = assignment.createdBy && assignment.createdBy.toString() === req.user._id.toString();
        const hasAssignedBatch = assignment.batches.some(b => batchIds.includes(b._id.toString()));
        
        if (!isCreator && !hasAssignedBatch) {
          return res.status(403).json({
            success: false,
            message: "Access denied to this assignment."
          });
        }
      }
    }

    res.status(200).json({
      success: true,
      assignment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Create new assignment
export const createAssignment = async (req, res) => {
  try {
    const { title, description, batches, dueDate, maxMarks } = req.body;

    // Validate required fields
    if (!title || !description || !batches || !dueDate || !maxMarks) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required fields",
      });
    }

    let batchIds;

    // multer + formData case
    if (Array.isArray(batches)) {
      batchIds = batches;
    } else if (typeof batches === "string") {
      batchIds = [batches];
    } else {
      return res.status(400).json({
        success: false,
        message: "Invalid batches format",
      });
    }

    // Check if batches exist
    const existingBatches = await Batch.find({ _id: { $in: batchIds } });
    if (existingBatches.length !== batchIds.length) {
      return res.status(400).json({
        success: false,
        message: "One or more batches not found",
      });
    }

    // Verify teacher owns all selected batches
    if (req.user && req.user.role === "Employee") {
      const teacherDoc = await Teacher.findOne({ phone: req.user.phone, isActive: true });
      if (teacherDoc) {
        const unauthorizedBatch = existingBatches.find(b => !b.teacher || b.teacher.toString() !== teacherDoc._id.toString());
        if (unauthorizedBatch) {
          return res.status(403).json({
            success: false,
            message: `You cannot assign assignments to batch ${unauthorizedBatch.batchName} because you are not its teacher.`,
          });
        }
      }
    }

    // Handle file uploads - FIXED
    const assignmentFiles = [];

    if (req.files && req.files.length > 0) {
      req.files.forEach((file) => {
        assignmentFiles.push({
          name: file.originalname,
          url: `/uploads/${file.filename}`,
          publicId: file.filename,
          type: file.mimetype,
        });
      });
    }

    // Create assignment
    const assignment = new Assignment({
      title,
      description,
      batches: batchIds,
      dueDate,
      maxMarks,
      assignmentFiles, // अब यह properly formatted array है
      createdBy: req.user.id,
    });

    await assignment.save();

    // Populate batches for response
    await assignment.populate("batches", "batchName");

    res.status(201).json({
      success: true,
      message: "Assignment created successfully",
      assignment,
    });
  } catch (error) {
    console.error("Error creating assignment:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Update assignment
export const updateAssignment = async (req, res) => {
  try {
    const { title, description, batches, dueDate, maxMarks } = req.body;
    const assignment = await Assignment.findById(req.params.id);

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Assignment not found",
      });
    }

    // Update fields
    if (title) assignment.title = title;
    if (description) assignment.description = description;
    if (dueDate) assignment.dueDate = dueDate;
    if (maxMarks) assignment.maxMarks = maxMarks;

    // Handle batches update
    if (batches) {
      let batchIds;
      if (Array.isArray(batches)) {
        batchIds = batches;
      } else if (typeof batches === "string") {
        const trimmed = batches.trim();
        batchIds = trimmed.startsWith("[") ? JSON.parse(trimmed) : [trimmed];
      } else {
        return res.status(400).json({
          success: false,
          message: "Invalid batches format",
        });
      }

      const existingBatches = await Batch.find({ _id: { $in: batchIds } });

      if (existingBatches.length !== batchIds.length) {
        return res.status(400).json({
          success: false,
          message: "One or more batches not found",
        });
      }

      assignment.batches = batchIds;
    }

    // Handle file uploads
    if (req.files && req.files.length > 0) {
      req.files.forEach((file) => {
        assignment.assignmentFiles.push({
          name: file.originalname,
          url: `/uploads/${file.filename}`,
          publicId: file.filename,
          type: file.mimetype,
        });
      });
    }

    await assignment.save();
    await assignment.populate("batches", "batchName");

    res.status(200).json({
      success: true,
      message: "Assignment updated successfully",
      assignment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Delete assignment
export const deleteAssignment = async (req, res) => {
  try {
    const assignment = await Assignment.findById(req.params.id);

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Assignment not found",
      });
    }

    // Delete associated files from Cloudinary
    if (assignment.assignmentFiles.length > 0) {
      for (const file of assignment.assignmentFiles) {
        if (file.publicId) {
          await deleteFile(file.publicId);
        }
      }
    }

    // Delete all submissions for this assignment
    const submissions = await Submission.find({ assignment: req.params.id });
    for (const submission of submissions) {
      if (submission.submittedFile && submission.submittedFile.publicId) {
        await deleteFile(submission.submittedFile.publicId);
      }
    }
    await Submission.deleteMany({ assignment: req.params.id });

    // Delete the assignment
    await Assignment.findByIdAndDelete(req.params.id);

    res.status(200).json({
      success: true,
      message: "Assignment deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Remove file from assignment
export const removeFileFromAssignment = async (req, res) => {
  try {
    const { assignmentId, fileIndex } = req.params;
    const assignment = await Assignment.findById(assignmentId);

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Assignment not found",
      });
    }

    if (fileIndex >= assignment.assignmentFiles.length) {
      return res.status(400).json({
        success: false,
        message: "File index out of range",
      });
    }

    // Delete the file from Cloudinary
    const fileToRemove = assignment.assignmentFiles[fileIndex];
    if (fileToRemove.publicId) {
      await deleteFile(fileToRemove.publicId);
    }

    // Remove the file from the array
    assignment.assignmentFiles.splice(fileIndex, 1);
    await assignment.save();

    res.status(200).json({
      success: true,
      message: "File removed successfully",
      assignment,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export const studentGetAllAssignments = async (req, res) => {
  try {
    // Check if student is authenticated
    if (!req.student) {
      return res.status(401).json({
        success: false,
        message: "Student authentication required",
      });
    }

    const student = req.student;
    
    // Find student document to get batches stored directly on Registration
    const studentDoc = await Registration.findById(student._id).select("batch");
    const studentBatchIds = studentDoc?.batch
      ? (Array.isArray(studentDoc.batch) ? studentDoc.batch : [studentDoc.batch])
      : [];

    // Find all batches associated with this student
    const batches = await Batch.find({
      $or: [
        { students: student._id },
        { _id: { $in: studentBatchIds } }
      ]
    }).select("_id batchName");

    if (!batches || batches.length === 0) {
      return res.status(200).json({
        success: true,
        message: "No batches found for this student",
        batches: [],
        assignments: [],
      });
    }
    
    // Batch IDs extract karo
    const batchIds = batches.map((batch) => batch._id);

    // Assignments find karo jo in batches me hain
    const assignments = await Assignment.find({
      batches: { $in: batchIds },
    })
      .populate("batches", "batchName")
      .populate({
        path: "submissions",
        populate: [
          { path: "student", select: "_id studentName email" },
          { path: "batch", select: "_id batchName" }
        ]
      })
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      batches: batches,
      assignments,
    });
  } catch (error) {
    console.error('Student assignments error:', error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Submit assignment
export const submitAssignment = async (req, res) => {
  try {
    const { assignmentId, batchId, description, submissionUrl } = req.body;
    const student = req.student;

    if (!assignmentId) {
      return res.status(400).json({
        success: false,
        message: "Assignment ID is required",
      });
    }

    if (!req.file && (!submissionUrl || !submissionUrl.trim())) {
      return res.status(400).json({
        success: false,
        message: "Please upload a file or provide a submission URL",
      });
    }

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Assignment not found",
      });
    }

    // Determine target batch (either provided batchId or auto-match student's batch in assignment)
    let targetBatchId = batchId;
    if (!targetBatchId) {
      const studentDoc = await Registration.findById(student._id).select("batch");
      const studentBatchIds = studentDoc?.batch ? (Array.isArray(studentDoc.batch) ? studentDoc.batch : [studentDoc.batch]) : [];
      const studentBatches = await Batch.find({
        $or: [{ students: student._id }, { _id: { $in: studentBatchIds } }]
      }).select("_id");
      const sBatchIds = studentBatches.map(b => b._id.toString());
      targetBatchId = assignment.batches.find(b => sBatchIds.includes(b.toString()))?.toString();
    }

    if (!targetBatchId || !assignment.batches.some(b => b.toString() === targetBatchId.toString())) {
      return res.status(400).json({
        success: false,
        message: "Invalid batch for this assignment",
      });
    }

    // Check if already submitted -> allow re-upload if not yet graded
    const existingSubmission = await Submission.findOne({
      assignment: assignmentId,
      student: student._id,
    });

    if (existingSubmission) {
      if (existingSubmission.graded) {
        return res.status(400).json({
          success: false,
          message: "Assignment already graded, cannot re-submit",
        });
      }

      if (req.file) {
        if (existingSubmission.submittedFile?.publicId) {
          await deleteFile(existingSubmission.submittedFile.publicId);
        }
        existingSubmission.submittedFile = {
          name: req.file.originalname,
          url: `/uploads/${req.file.filename}`,
          publicId: req.file.filename,
          type: req.file.mimetype,
        };
      }
      if (description !== undefined) existingSubmission.description = description;
      if (submissionUrl !== undefined) existingSubmission.submissionUrl = submissionUrl.trim();
      existingSubmission.batch = targetBatchId;
      existingSubmission.submittedAt = new Date();

      await existingSubmission.save();

      return res.status(200).json({
        success: true,
        message: "Assignment re-submitted successfully",
        submission: existingSubmission,
      });
    }

    const submissionData = {
      assignment: assignmentId,
      student: student._id,
      batch: targetBatchId,
      description: description || "",
      submissionUrl: submissionUrl ? submissionUrl.trim() : "",
      submittedAt: new Date(),
    };

    if (req.file) {
      submissionData.submittedFile = {
        name: req.file.originalname,
        url: `/uploads/${req.file.filename}`,
        publicId: req.file.filename,
        type: req.file.mimetype,
      };
    }

    const submission = new Submission(submissionData);
    await submission.save();

    // Add submission to assignment
    if (!assignment.submissions.includes(submission._id)) {
      assignment.submissions.push(submission._id);
      await assignment.save();
    }

    res.status(201).json({
      success: true,
      message: "Assignment submitted successfully",
      submission,
    });
  } catch (error) {
    console.error("Submit assignment error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Grade assignment (Add marks and feedback)
export const gradeAssignment = async (req, res) => {
  try {
    const { id } = req.params;
    const { batchId, grades } = req.body;

    if (!batchId || !grades || !Array.isArray(grades)) {
      return res.status(400).json({
        success: false,
        message: "Batch ID and grades are required",
      });
    }

    const assignment = await Assignment.findById(id);
    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Assignment not found",
      });
    }

    // Verify if teacher is assigned to this batch
    if (req.user && req.user.role === "Employee") {
      const teacherDoc = await Teacher.findOne({ phone: req.user.phone, isActive: true });
      if (teacherDoc) {
        const hasAccess = assignment.batches.some(b => b.toString() === batchId);
        if (!hasAccess) {
          return res.status(403).json({
            success: false,
            message: "You do not have access to grade this batch's assignment.",
          });
        }
        
        // Also ensure the batch has this teacher
        const targetBatch = await Batch.findById(batchId);
        if (!targetBatch || !targetBatch.teacher || targetBatch.teacher.toString() !== teacherDoc._id.toString()) {
          return res.status(403).json({
            success: false,
            message: "You are not the assigned teacher for this batch.",
          });
        }
      }
    }

    // Process each grade
    for (const grade of grades) {
      const { studentId, marks, remarks } = grade;

      // Find if submission already exists
      let submission = await Submission.findOne({
        assignment: id,
        student: studentId,
      });

      if (!submission) {
        // Create a new submission record for grading if it doesn't exist
        submission = new Submission({
          assignment: id,
          student: studentId,
          batch: batchId,
          marks: marks,
          feedback: remarks,
          graded: true,
          gradedBy: req.user.id,
          gradedAt: new Date(),
        });
        await submission.save();

        // Add submission reference to assignment
        assignment.submissions.push(submission._id);
      } else {
        // Update existing submission
        submission.marks = marks;
        submission.feedback = remarks;
        submission.graded = true;
        submission.gradedBy = req.user.id;
        submission.gradedAt = new Date();
        await submission.save();
      }
    }

    await assignment.save();

    // Fetch updated assignment with populated data for the frontend
    const updatedAssignment = await Assignment.findById(id)
      .populate("batches", "batchName")
      .populate({
        path: "submissions",
        populate: [
          { path: "student", select: "studentName email" },
          { path: "batch", select: "batchName" },
        ],
      });

    res.status(200).json({
      success: true,
      message: "Grades saved successfully",
      assignment: updatedAssignment,
    });
  } catch (error) {
    console.error("Grade assignment error:", error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

// Delete a student's submission (Admin / Employee)
export const deleteSubmission = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(403).json({
        success: false,
        message: "Only Admin or Employee can delete student submissions",
      });
    }

    const { submissionId } = req.params;
    const submission = await Submission.findById(submissionId);

    if (!submission) {
      return res.status(404).json({
        success: false,
        message: "Submission not found",
      });
    }

    if (submission.submittedFile?.publicId) {
      await deleteFile(submission.submittedFile.publicId);
    }

    await Assignment.updateMany(
      { submissions: submission._id },
      { $pull: { submissions: submission._id } }
    );

    await Submission.findByIdAndDelete(submissionId);

    return res.status(200).json({
      success: true,
      message: "Student submission deleted successfully",
    });
  } catch (error) {
    console.error("Delete submission error:", error);
    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
