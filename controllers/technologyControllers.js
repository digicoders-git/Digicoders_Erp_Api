// ===== TECHNOLOGY CRUD =====
import TranningModal from "../models/tranning.js";
import TechnologyModal from "../models/technology.js";
import Registration from "../models/regsitration.js";
export const technologyController = async (req, res) => {
  const { action } = req.params;

  try {
    switch (action) {
      case "create":
        await createTechnology(req, res);
        break;

      case "getAll":
        await getAllTechnologies(req, res);
        break;

      case "getById":
        await getTechnologyById(req, res);
        break;

      case "update":
        await updateTechnology(req, res);
        break;

      case "delete":
        await deleteTechnology(req, res);
        break;

      case "getByTrainingDuration":
        await getTechnologiesByTrainingDuration(req, res);
        break;

      default:
        return res.status(400).json({
          success: false,
          message:
            "Invalid action. Available actions: create, getAll, getById, update, delete, getByTrainingType",
        });
    }
  } catch (error) {
    console.error("Technology Controller Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
};
const createTechnology = async (req, res) => {
  try {
    const { name, duration, price } = req.body;

    if (!name || !duration || !price) {
      return res.status(400).json({
        success: false,
        message: "Name, duration and price are required",
      });
    }

    const newTechnology = await TechnologyModal.create({
      name,
      duration,
      price,
    });

    return res.status(201).json({
      success: true,
      message: "Technology created successfully",
      data: newTechnology,
    });

  } catch (error) {
    console.error(error);

    // ✅ Duplicate name + duration
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "Technology with this name already exists for this duration",
      });
    }

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};


// const getAllTechnologies = async (req, res) => {
//   try {

//     const technologies = await TechnologyModal.find().populate("duration","name")
//       .sort({ createdAt: -1 })
//       .limit(limit * 1)
//       .skip((page - 1) * limit);

//     const total = await TechnologyModal.countDocuments();

//     return res.status(200).json({
//       success: true,
//       message: "Technologies retrieved successfully",
//       data: technologies,
//       pagination: {
//         current: page,
//         pages: Math.ceil(total / limit),
//         total,
//       },
//     });
//   } catch (error) {
//     throw error;
//   }
// };
const getAllTechnologies = async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 1000;
    const search = req.query.search || "";
    const sortBy = req.query.sortBy || "createdAt";
    const sortOrder = req.query.sortOrder === "asc" ? 1 : -1;
    const eduYear = req.query.eduYear; // Add eduYear filter
    const sessionYear = req.headers["x-session-year"] || req.query.sessionYear;
    
    const query = {};
    if (search) {
      query.name = { $regex: search, $options: "i" };
    }
    // Handle filters
    const excludeFields = ["page", "limit", "search", "sortBy", "sortOrder", "eduYear", "sessionYear"];
    const filters = { ...req.query };
    excludeFields.forEach((field) => delete filters[field]);
    // Example: Handle isActive boolean filter
    if (filters.isActive !== undefined) {
      if (filters.isActive === 'true' || filters.isActive === 'Active') query.isActive = true;
      if (filters.isActive === 'false' || filters.isActive === 'Inactive') query.isActive = false;
      delete filters.isActive;
    }
    // Add remaining filters
    Object.keys(filters).forEach((key) => {
      if (filters[key] && filters[key] !== "All") {
        query[key] = filters[key];
      }
    });
    const technologies = await TechnologyModal.find(query)
      .populate("duration", "name")
      .sort({ [sortBy]: sortOrder })
      .limit(limit * 1)
      .skip((page - 1) * limit);
    
    // Get registration counts for each technology with eduYear filter
    const technologiesWithCounts = await Promise.all(
      technologies.map(async (technology) => {
        const registrationQuery = {
          technology: technology._id,
          status: { $in: ["accepted", "new", "pending"] }
        };
        
        // Add eduYear filter if provided
        if (eduYear && eduYear !== "All" && eduYear !== "") {
          registrationQuery.eduYear = eduYear;
        }

        // Add sessionYear filter if provided
        if (sessionYear && sessionYear !== "All" && sessionYear !== "" && !isNaN(parseInt(sessionYear, 10))) {
          const yearInt = parseInt(sessionYear, 10);
          const start = new Date(`${yearInt}-01-01T00:00:00.000Z`);
          const end = new Date(`${yearInt}-12-31T23:59:59.999Z`);
          registrationQuery.$or = [
            { sessionYear: String(yearInt) },
            { sessionYear: { $exists: false }, createdAt: { $gte: start, $lte: end } },
            { sessionYear: null, createdAt: { $gte: start, $lte: end } },
            { sessionYear: "", createdAt: { $gte: start, $lte: end } },
          ];
        }
        
        const registrationCount = await Registration.countDocuments(registrationQuery);
        
        return {
          ...technology.toObject(),
          registrationCount
        };
      })
    );
    
    const totalRecords = await TechnologyModal.countDocuments(query);
    const totalPages = Math.ceil(totalRecords / limit);
    return res.status(200).json({
      success: true,
      message: "Technologies retrieved successfully",
      data: technologiesWithCounts,
      pagination: {
        currentPage: page,
        limit,
        totalPages,
        totalRecords,
      },
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
const getTechnologyById = async (req, res) => {
  try {
    const { id } = req.params;

    const technology = await TechnologyModal.findById(id);

    if (!technology) {
      return res.status(404).json({
        success: false,
        message: "Technology not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Technology retrieved successfully",
      data: technology,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid technology ID format",
      });
    }
    throw error;
  }
};

const updateTechnology = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, duration, isActive, price } = req.body;

    const existingTechnology = await TechnologyModal.findById(id);
    if (!existingTechnology) {
      return res.status(404).json({
        success: false,
        message: "Technology not found",
      });
    }

    const updateData = {};
    if (name) updateData.name = name;

    if (duration) updateData.duration = duration;
    if (price) updateData.price = price;
    if (typeof isActive !== "undefined") updateData.isActive = isActive;

    const updatedTechnology = await TechnologyModal.findByIdAndUpdate(
      id,
      updateData,
      { new: true, runValidators: true }
    );

    return res.status(200).json({
      success: true,
      message: "Technology updated successfully",

    });
  } catch (error) {
    throw error;
  }
};

const deleteTechnology = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Technology ID is required",
      });
    }
    const technology = await TechnologyModal.findByIdAndDelete(id);
    if (!technology) {
      return res.status(404).json({
        success: false,
        message: "Technology not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Technology deleted successfully",
      data: technology,
    });
  } catch (error) {
    throw error;
  }
};

const getTechnologiesByTrainingDuration = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Training id is required",
      });
    }
    const tranning = await TranningModal.findById(id);
    const technologies = await TechnologyModal.find({
      duration: tranning.duration,
      isActive: true,
    }).sort({ name: 1 });

    return res.status(200).json({
      success: true,
      message: "Technologies retrieved successfully",
      data: technologies,
    });
  } catch (error) {
    throw error;
  }
};
