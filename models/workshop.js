import mongoose from "mongoose";

const workshopSchema = new mongoose.Schema(
  {
    college: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      required: true,
    },
    workshopName: {
      type: String,
      required: true,
      trim: true,
    },
    date: {
      type: Date,
      required: true,
    },
    teachers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Teachers",
      },
    ],
    branch: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Branch",
      required: true,
    },
    mode: {
      type: String,
      enum: ["Online", "Offline"],
      default: "Offline",
    },
    degrees: {
      type: [String],
      default: [],
    },
    eduYears: {
      type: [String],
      default: [],
    },
    degreeYears: [
      {
        degree: { type: String, trim: true, default: "" },
        years: { type: [String], default: [] },
      },
    ],
    remark: {
      type: String,
      trim: true,
      default: "",
    },
    sessionYear: {
      type: String,
      default: () => String(new Date().getFullYear()),
    },
    addedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  { timestamps: true }
);

const Workshop = mongoose.model("Workshop", workshopSchema);
export default Workshop;
