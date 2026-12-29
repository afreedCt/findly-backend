import express from "express";
import authenticateToken from "../middlewares/jwtMiddleware.js";
import {
  getConversation,
  listConversations,
  sendConversationMessage,
  updateHandoff,
} from "../controllers/conversationController.js";

const router = express.Router();
router.use(authenticateToken);
router.get("/", listConversations);
router.get("/:id", getConversation);
router.post("/:id/messages", sendConversationMessage);
router.put("/:id/handoff", updateHandoff);
export default router;
