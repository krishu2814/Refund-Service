const state = {
  decisions: {
    AUTO_APPROVED: 0,
    ESCALATED_TO_HUMAN: 0,
    DENIED: 0,
  },
  gatewayFailuresTotal: 0,
  humanApprovedTotal: 0,
  humanRejectedTotal: 0,
};

const recordPolicyDecision = (decision) => {
  if (state.decisions[decision] !== undefined) {
    state.decisions[decision] += 1;
  }
};

const recordGatewayFailure = () => {
  state.gatewayFailuresTotal += 1;
};

const recordHumanReview = (outcome) => {
  if (outcome === "APPROVED") state.humanApprovedTotal += 1;
  if (outcome === "REJECTED") state.humanRejectedTotal += 1;
};

const renderPrometheusMetrics = () => {
  const lines = [
    "# HELP refund_policy_decisions_total Total deterministic refund policy engine outcomes.",
    "# TYPE refund_policy_decisions_total counter",
    ...Object.entries(state.decisions).map(
      ([decision, count]) => `refund_policy_decisions_total{decision="${decision}"} ${count}`
    ),
    "# HELP refund_gateway_failures_total Total refund gateway failures escalated to human review.",
    "# TYPE refund_gateway_failures_total counter",
    `refund_gateway_failures_total ${state.gatewayFailuresTotal}`,
    "# HELP refund_human_review_actions_total Total admin HITL review queue decisions.",
    "# TYPE refund_human_review_actions_total counter",
    `refund_human_review_actions_total{outcome="APPROVED"} ${state.humanApprovedTotal}`,
    `refund_human_review_actions_total{outcome="REJECTED"} ${state.humanRejectedTotal}`,
  ];
  return lines.join("\n") + "\n";
};

module.exports = {
  recordPolicyDecision,
  recordGatewayFailure,
  recordHumanReview,
  renderPrometheusMetrics,
};
