export function claimSwitchPolicy(handoff = {}) {
  if (
    handoff.status === "completed" ||
    handoff.finderGivenAt ||
    handoff.claimantReceivedAt
  ) {
    return {
      allowed: false,
      requiresAdmin: true,
      cancelHandoff: false,
      reason: "A physical return confirmation exists",
    };
  }
  return {
    allowed: true,
    requiresAdmin: false,
    cancelHandoff: ["proposed", "agreed", "awaiting_confirmation"].includes(
      handoff.status,
    ),
    reason: "The previous conversation will be preserved as read-only",
  };
}

export function handoffActionAllowed({
  action,
  isFinder,
  status,
  handoff = {},
}) {
  if (action === "propose")
    return isFinder && ["not_started", "cancelled"].includes(status);
  if (action === "accept") return !isFinder && status === "proposed";
  if (action === "confirm_given")
    return isFinder && status === "agreed" && !handoff.finderGivenAt;
  if (action === "confirm_received")
    return (
      !isFinder &&
      status === "awaiting_confirmation" &&
      Boolean(handoff.finderGivenAt) &&
      !handoff.claimantReceivedAt
    );
  if (action === "cancel")
    return (
      isFinder &&
      ["proposed", "agreed"].includes(status) &&
      !handoff.finderGivenAt &&
      !handoff.claimantReceivedAt
    );
  if (action === "dispute")
    return ["proposed", "agreed", "awaiting_confirmation"].includes(status);
  return false;
}
