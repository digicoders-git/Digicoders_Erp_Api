import express from "express";
import { auth } from "../middleware/auth.js";
import {
  createWorkshop,
  getAllWorkshops,
  updateWorkshop,
  deleteWorkshop,
  getCollegeWorkshopStudents,
} from "../controllers/workshopController.js";

const router = express.Router();

router.post("/", auth, createWorkshop);
router.get("/", auth, getAllWorkshops);
router.get("/college-students/:collegeId", auth, getCollegeWorkshopStudents);
router.put("/:id", auth, updateWorkshop);
router.delete("/:id", auth, deleteWorkshop);

export default router;
