import express from "express";
import {
  addDismissMessageController,
  addDonationMessageController,
  addMessageController,
  getUserMessageController,
  markAllMessagesReadController,
  messageCountController,
  updateMessageToSeenController,
} from "../controllers/messageController.js";
import jwtMiddleware from "../middlewares/jwtMiddleware.js";
import { authorizeRoles } from "../middlewares/jwtMiddleware.js";

const messageRouter = express.Router();

messageRouter.post("/", jwtMiddleware, addMessageController);
messageRouter.get("/", jwtMiddleware, getUserMessageController);
messageRouter.put("/read-all", jwtMiddleware, markAllMessagesReadController);
messageRouter.put("/:id", jwtMiddleware, updateMessageToSeenController);
messageRouter.post("/donation", jwtMiddleware, addDonationMessageController);
messageRouter.post(
  "/dismiss",
  jwtMiddleware,
  authorizeRoles("admin"),
  addDismissMessageController,
);
messageRouter.post("/count", jwtMiddleware, messageCountController);

export default messageRouter;
