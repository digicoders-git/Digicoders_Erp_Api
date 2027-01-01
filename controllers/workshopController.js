import mongoose from "mongoose";
import Workshop from "../models/workshop.js";
import Registration from "../models/regsitration.js";

export const createWorkshop = async (req, res) => {
  try {
    const {
      college,
      workshopName,
      date,
      teachers,
      branch,
      mode,
      degrees,
      eduYears,
      degreeYears,
      remark,
      sessionYear,
    } = req.body;

    if (!college || !workshopName || !date || !branch) {
      return res.status(400).json({
        success: false,
        message: "College, Workshop Name, Date, and Branch are required",
      });
    }

    const activeSessionYear =
      (sessionYear && sessionYear !== "All" ? sessionYear : null) ||
      (req.query.sessionYear && req.query.sessionYear !== "All" ? req.query.sessionYear : null) ||
      String(new Date(date).getFullYear() || new Date().getFullYear());

    const cleanedDegreeYears = Array.isArray(degreeYears)
      ? degreeYears
          .filter((dy) => dy && dy.degree)
          .map((dy) => ({
            degree: String(dy.degree).trim(),
            years: Array.isArray(dy.years) ? dy.years : [],
          }))
      : [];

    const flatDegrees = cleanedDegreeYears.length
      ? cleanedDegreeYears.map((dy) => dy.degree)
      : Array.isArray(degrees)
      ? degrees
      : [];
    const flatYears = cleanedDegreeYears.length
      ? [...new Set(cleanedDegreeYears.flatMap((dy) => dy.years || []))]
      : Array.isArray(eduYears)
      ? eduYears
      : [];

    const workshop = await Workshop.create({
      college,
      workshopName: workshopName.trim(),
      date: new Date(date),
      teachers: Array.isArray(teachers) ? teachers : [],
      branch,
      mode: mode === "Online" ? "Online" : "Offline",
      degrees: flatDegrees,
      eduYears: flatYears,
      degreeYears: cleanedDegreeYears,
      remark: remark ? remark.trim() : "",
      sessionYear: String(activeSessionYear),
      addedBy: req.user?._id,
    });

    const populated = await Workshop.findById(workshop._id)
      .populate("college", "name shortName state district address contacts")
      .populate("teachers", "name phone")
      .populate("branch", "name location")
      .lean();

    return res.status(201).json({
      success: true,
      message: "Workshop added successfully",
      data: populated,
    });
  } catch (error) {
    console.error("Error creating workshop:", error);
    return res.status(500).json({
      success: false,
      message: "Error creating workshop",
      error: error.message,
    });
  }
};

export const getAllWorkshops = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      search = "",
      college,
      branch,
      mode,
      sortBy = "date",
      sortOrder = "desc",
    } = req.query;

    const sessionYear = req.headers["x-session-year"] || req.query.sessionYear;
    const filter = {};

    if (college && college !== "All") {
      filter.college = new mongoose.Types.ObjectId(college);
    }
    if (branch && branch !== "All") {
      filter.branch = new mongoose.Types.ObjectId(branch);
    }
    if (mode && mode !== "All") {
      filter.mode = mode;
    }

    if (sessionYear && sessionYear !== "All" && sessionYear !== "") {
      const yearInt = parseInt(sessionYear, 10);
      if (!isNaN(yearInt)) {
        const start = new Date(`${yearInt}-01-01T00:00:00.000Z`);
        const end = new Date(`${yearInt}-12-31T23:59:59.999Z`);
        filter.$and = filter.$and || [];
        filter.$and.push({
          $or: [
            { sessionYear: String(yearInt) },
            { sessionYear: { $exists: false }, date: { $gte: start, $lte: end } },
            { sessionYear: null, date: { $gte: start, $lte: end } },
            { sessionYear: "", date: { $gte: start, $lte: end } },
          ],
        });
      }
    }

    if (search && search.trim()) {
      const rx = { $regex: search.trim(), $options: "i" };
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [{ workshopName: rx }, { remark: rx }, { degrees: rx }, { eduYears: rx }],
      });
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, parseInt(limit, 10) || 20);
    const skip = (pageNum - 1) * limitNum;

    const sortDir = sortOrder === "asc" ? 1 : -1;
    const allowedSort = ["date", "workshopName", "mode", "createdAt"];
    const sortField = allowedSort.includes(sortBy) ? sortBy : "date";

    const [workshops, total] = await Promise.all([
      Workshop.find(filter)
        .populate("college", "name shortName state district address contacts")
        .populate("teachers", "name phone")
        .populate("branch", "name location")
        .sort({ [sortField]: sortDir, createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Workshop.countDocuments(filter),
    ]);

    // Attach registered student count per college
    const collegeIds = [
      ...new Set(workshops.map((w) => w.college?._id?.toString()).filter(Boolean)),
    ].map((id) => new mongoose.Types.ObjectId(id));

    const regCounts = collegeIds.length
      ? await Registration.aggregate([
          { $match: { collegeName: { $in: collegeIds }, isCancelled: { $ne: true } } },
          { $group: { _id: "$collegeName", count: { $sum: 1 } } },
        ])
      : [];

    const countMap = new Map(regCounts.map((c) => [String(c._id), c.count]));
    const data = workshops.map((w) => ({
      ...w,
      collegeRegisteredCount: w.college?._id ? countMap.get(String(w.college._id)) || 0 : 0,
    }));

    return res.status(200).json({
      success: true,
      data,
      pagination: {
        currentPage: pageNum,
        totalPages: Math.ceil(total / limitNum) || 0,
        totalRecords: total,
        limit: limitNum,
      },
    });
  } catch (error) {
    console.error("Error fetching workshops:", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching workshops",
      error: error.message,
    });
  }
};

export const getWorkshopById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: "Invalid workshop ID" });
    }
    const workshop = await Workshop.findById(id)
      .populate("college", "name shortName state district address contacts")
      .populate("teachers", "name phone")
      .populate("branch", "name location")
      .lean();

    if (!workshop) {
      return res.status(404).json({ success: false, message: "Workshop not found" });
    }

    return res.status(200).json({
      success: true,
      data: workshop,
    });
  } catch (error) {
    console.error("Error fetching workshop by ID:", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching workshop",
      error: error.message,
    });
  }
};

export const updateWorkshop = async (req, res) => {
  try {
    const { id } = req.params;
    const updates = { ...req.body };
    if (updates.workshopName) updates.workshopName = updates.workshopName.trim();
    if (updates.date) updates.date = new Date(updates.date);
    if (updates.remark !== undefined) updates.remark = String(updates.remark).trim();
    if (Array.isArray(updates.degreeYears)) {
      const cleaned = updates.degreeYears
        .filter((dy) => dy && dy.degree)
        .map((dy) => ({
          degree: String(dy.degree).trim(),
          years: Array.isArray(dy.years) ? dy.years : [],
        }));
      updates.degreeYears = cleaned;
      updates.degrees = cleaned.map((dy) => dy.degree);
      updates.eduYears = [...new Set(cleaned.flatMap((dy) => dy.years || []))];
    }

    const updated = await Workshop.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true, runValidators: true }
    )
      .populate("college", "name shortName state district address contacts")
      .populate("teachers", "name phone")
      .populate("branch", "name location")
      .lean();

    if (!updated) {
      return res.status(404).json({ success: false, message: "Workshop not found" });
    }

    return res.status(200).json({
      success: true,
      message: "Workshop updated successfully",
      data: updated,
    });
  } catch (error) {
    console.error("Error updating workshop:", error);
    return res.status(500).json({
      success: false,
      message: "Error updating workshop",
      error: error.message,
    });
  }
};

export const deleteWorkshop = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await Workshop.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: "Workshop not found" });
    }
    return res.status(200).json({
      success: true,
      message: "Workshop deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting workshop:", error);
    return res.status(500).json({
      success: false,
      message: "Error deleting workshop",
      error: error.message,
    });
  }
};

export const getCollegeWorkshopStudents = async (req, res) => {
  try {
    const { collegeId } = req.params;
    const { year = "All", eduYear = "All" } = req.query;

    if (!mongoose.Types.ObjectId.isValid(collegeId)) {
      return res.status(400).json({ success: false, message: "Invalid college ID" });
    }

    const filter = {
      collegeName: new mongoose.Types.ObjectId(collegeId),
    };

    if (eduYear && eduYear !== "All") {
      filter.eduYear = eduYear;
    }

    if (year && year !== "All" && year !== "") {
      const yearInt = parseInt(year, 10);
      if (!isNaN(yearInt)) {
        const start = new Date(`${yearInt}-01-01T00:00:00.000Z`);
        const end = new Date(`${yearInt}-12-31T23:59:59.999Z`);
        filter.$or = [
          { sessionYear: String(yearInt) },
          { sessionYear: { $exists: false }, createdAt: { $gte: start, $lte: end } },
          { sessionYear: null, createdAt: { $gte: start, $lte: end } },
          { sessionYear: "", createdAt: { $gte: start, $lte: end } },
        ];
      }
    }

    const students = await Registration.find(filter)
      .select(
        "userid studentName mobile email training technology education eduYear sessionYear status trainingFeeStatus totalFee discount finalFee paidAmount dueAmount isCancelled createdAt"
      )
      .populate("training", "name")
      .populate("technology", "name")
      .populate("education", "name")
      .sort({ createdAt: -1 })
      .lean();

    const summary = {
      totalRegistered: students.length,
      acceptedCount: students.filter((s) => !s.isCancelled && s.status === "accepted").length,
      newCount: students.filter((s) => !s.isCancelled && s.status === "new").length,
      fullPaidCount: students.filter(
        (s) => !s.isCancelled && (s.trainingFeeStatus === "full paid" || Number(s.dueAmount || 0) <= 0)
      ).length,
      dueCount: students.filter((s) => !s.isCancelled && Number(s.dueAmount || 0) > 0).length,
      cancelledCount: students.filter((s) => s.isCancelled).length,
    };

    return res.status(200).json({
      success: true,
      data: students,
      summary,
    });
  } catch (error) {
    console.error("Error fetching college workshop students:", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching registered students",
      error: error.message,
    });
  }
};
