// Jeff (Dec 15 9 PM): "They talk a bit slow all the time." Every host voice runs at this speed,
// on top of pace instructions, for an upbeat commercial-radio delivery. Override with TTS_SPEED,
// or from /admin (Host & Station Settings).
// Dec 17: Jeff said talking was slightly too fast, so the base dropped from 1.2 to 1.08.
// Dec 18: Jeff said the hosts were still "a little too fast", so the base eased from 1.08 to 1.03.
export const DEFAULT_HOST_SPEED = 1.03;
// The base speed before Dec 18. A speed saved in /admin at exactly this value is the old default,
// not a deliberate choice, so it follows the new default.
export const PREVIOUS_DEFAULT_HOST_SPEED = 1.08;
