import mongoose from "mongoose";

const collegeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    shortName: {
      type: String,
      trim: true,
      default: "",
    },
    district: String,
    state: String,
    address: String,
    course: [String],
    contacts: [
      {
        designation: { type: String, trim: true, default: "" },
        name: { type: String, trim: true, default: "" },
        mobile: { type: String, trim: true, default: "" },
      },
    ],
    tpoNo1: String,
    tpoNo2: String,
    hodNo: String,
    isActive: {
      type: Boolean,
      default: true,
    },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

const College = mongoose.model("College", collegeSchema);

export default College;
