import test from "node:test";
import assert from "node:assert/strict";
import {
  claimSwitchPolicy,
  handoffActionAllowed,
} from "../services/claimPolicy.js";
import {
  canSendConversationMessage,
  isConversationParticipant,
} from "../services/conversationAccess.js";

test("approved claim can switch before physical handoff and cancels an uncompleted proposal", () => {
  assert.deepEqual(claimSwitchPolicy({ status: "not_started" }).allowed, true);
  assert.equal(claimSwitchPolicy({ status: "agreed" }).cancelHandoff, true);
});

test("claim switching requires admin review after either physical confirmation", () => {
  assert.equal(
    claimSwitchPolicy({
      status: "awaiting_confirmation",
      finderGivenAt: new Date(),
    }).requiresAdmin,
    true,
  );
  assert.equal(
    claimSwitchPolicy({ status: "completed", claimantReceivedAt: new Date() })
      .allowed,
    false,
  );
});

test("handoff confirmation is limited to the correct participant role", () => {
  assert.equal(
    handoffActionAllowed({
      action: "confirm_given",
      isFinder: true,
      status: "agreed",
    }),
    true,
  );
  assert.equal(
    handoffActionAllowed({
      action: "confirm_given",
      isFinder: false,
      status: "agreed",
    }),
    false,
  );
  assert.equal(
    handoffActionAllowed({
      action: "confirm_received",
      isFinder: false,
      status: "awaiting_confirmation",
      handoff: { finderGivenAt: new Date() },
    }),
    true,
  );
  assert.equal(
    handoffActionAllowed({
      action: "confirm_received",
      isFinder: true,
      status: "awaiting_confirmation",
      handoff: { finderGivenAt: new Date() },
    }),
    false,
  );
});

test("conversation access is participant-only and read-only after revocation", () => {
  const conversation = { finderId: "finder-1", claimantId: "claimant-1" };
  assert.equal(isConversationParticipant(conversation, "finder-1"), true);
  assert.equal(isConversationParticipant(conversation, "other-user"), false);
  assert.equal(
    canSendConversationMessage({
      conversation: { ...conversation, readOnlyAt: new Date() },
      claim: { status: "revoked" },
    }),
    false,
  );
  assert.equal(
    canSendConversationMessage({ conversation, claim: { status: "approved" } }),
    true,
  );
});
