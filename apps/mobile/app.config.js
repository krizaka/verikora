/** `app.json` is the config; the Expo account that owns the project comes from the environment of whoever builds, never from this public repository. */
module.exports = function mobileConfig({ config }) {
  const owner = process.env.MOBILE_BUILD_OWNER;
  return owner ? { ...config, owner } : config;
};
