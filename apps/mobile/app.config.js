/** `app.json` is the config; the Expo account that owns the project comes from the environment of whoever builds, never from this public repository. */
module.exports = ({ config }) => ({
  ...config,
  ...(process.env.MOBILE_BUILD_OWNER ? { owner: process.env.MOBILE_BUILD_OWNER } : {}),
});
