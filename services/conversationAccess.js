const idOf = (value) => String(value?._id || value || "");

export function isConversationParticipant(conversation, userId) {
  return (
    idOf(conversation?.finderId) === String(userId) ||
    idOf(conversation?.claimantId) === String(userId)
  );
}

export function canSendConversationMessage({ conversation, claim }) {
  return Boolean(
    conversation &&
    !conversation.readOnlyAt &&
    claim &&
    ["approved", "handover_pending", "disputed"].includes(claim.status),
  );
}
