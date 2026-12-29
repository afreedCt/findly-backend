import MESSAGE from "../Models/messageModel.js";

export const addMessageController = async (req, res) => {
  const { title, text, receiverId, type, postId, email, username, profilePic } =
    req.body;
  const senderId = req.userId;

  if (!receiverId || String(receiverId) === String(senderId) || !title?.trim() || !text?.trim() || text.length > 3000) return res.status(422).json({ success: false, message: "Valid message details are required" });

  try {
    const msg = await MESSAGE.create({
      senderId,
      receiverId,
      title,
      text,
      type,
      postId,
      // Recipient profile fields are never accepted from a sender.
    });
    res
      .status(201)
      .json({ success: true, message: "successfully created message", msg });
  } catch (error) {
    res
      .status(401)
      .json({ success: false, message: "error to add message", err: error });
  }
};

export const getUserMessageController = async (req, res) => {
  const userId = req.userId;

  try {
    const userMessages = await MESSAGE.find({ receiverId: userId }).sort({
      createdAt: -1,
    });
    res.status(201).json({
      success: true,
      message: "successfully geting all messages",
      messages: userMessages,
    });
  } catch (error) {
    res.status(401).json({
      success: false,
      message: "error to get user message",
      err: error,
    });
  }
};

export const updateMessageToSeenController = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  try {
    if (status !== "read") return res.status(422).json({ success: false, message: "Invalid message status" });
    const updatedMessage = await MESSAGE.findOneAndUpdate(
      { _id: id, receiverId: req.userId },
      { status },
      { new: true }
    );
    res.status(201).json({
      success: true,
      message: "successfully updated message status",
      updatedMessage,
    });
  } catch (error) {
    res.status(401).json({
      success: false,
      message: "error to update message status",
      err: error,
    });
  }
};

export const addDonationMessageController = async (req, res) => {
  const { title, text, type } = req.body;
  const receiverId = req.userId;

  // console.log("message : ", req.body);

  try {
    const msg = await MESSAGE.create({ title, text, type, receiverId });
    // console.log(msg);
    res
      .status(201)
      .json({ success: true, message: "successfully created message", msg });
  } catch (error) {
    console.log(error);
    res.status(501).json({
      success: false,
      message: "error to add donation message",
      err: error,
    });
  }
};

export const addDismissMessageController=async(req,res)=>{
    const {receiverId,title,text,type}=req.body
    const userId=req.userId
    // const postId=req.body.postId?req.body.postId:''
    try {
        if (!req.user?.role || req.user.role !== "admin") return res.status(403).json({ success: false, message: "Forbidden" });
        const msg=await MESSAGE.create({
            receiverId,
            title,
            text,
            type,
            senderId:userId,
            // postId
        })
        res.status(201).json({success:true,message:"dismiss messsage created",msg})
    } catch (error) {
        res
      .status(401)
      .json({ success: false, message: "error to add dismiss message", err: error.message });
    }
}

export const messageCountController=async(req,res)=>{
  const userId=req.userId
  try {
    const messageCount=await MESSAGE.countDocuments({receiverId:userId , status:"unread"})
    res.status(201).json({success:true,message:"successfully geting message count",messageCount})
  } catch (error) {
    res.status(501).json({success:false,message:"error to get message count",err:error.message})
  }
}
