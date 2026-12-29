import mongoose, { mongo } from "mongoose";
import USER from "./userModel.js";
import POST from "./postModel.js";

const claimSchema=new mongoose.Schema({
    // postId:{
    //     type:mongoose.Schema.Types.ObjectId,
    //     ref:POST,
    //     required:true
    // },
    postId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:POST,
        required:true
    },
    claimerId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:USER,
        required:true
    },
    message:{
        type:String,
        required:true 
    },
    status:{
        type:String,
        enum:["pending","approved","rejected","cancelled"],
        default:"pending"
    },
    verificationAnswers: { type: String, maxlength: 3000, select: false },
},{timestamps:true})

claimSchema.index({ postId: 1, claimerId: 1, status: 1 });

const CLAIM=mongoose.model("claims",claimSchema)

export default CLAIM
