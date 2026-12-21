const path = require('path');

module.exports = {
  apps: [
    {
      name: "osgb-fatura",
      script: "server.js",
      cwd: __dirname,
      env: {
        NODE_ENV: "production",
        NODE_SKIP_PLATFORM_CHECK: "1",
        PORT: 5000
      }
    },
    {
      name: "osgb-tetkik",
      script: "dist/server.cjs",
      cwd: path.join(__dirname, "osgb-tetkik-takip"),
      env: {
        NODE_ENV: "production",
        NODE_SKIP_PLATFORM_CHECK: "1",
        PORT: 4000
      }
    },
    {
      name: "osgb-crm",
      script: "dist/server.cjs",
      cwd: path.join(__dirname, "..", "crm"),
      env: {
        NODE_ENV: "production",
        NODE_SKIP_PLATFORM_CHECK: "1",
        PORT: 6060
      }
    }
  ]
};
