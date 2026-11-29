/** Modèles Claude proposés pour la relecture automatique des fiches (réglage review.ai_model). */
export const AI_REVIEW_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] as const;
export type AiReviewModel = (typeof AI_REVIEW_MODELS)[number];
