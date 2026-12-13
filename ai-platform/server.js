require('dotenv').config();

const { createApp } = require('./src/http/createApp');

const app = createApp();
const port = Number(process.env.PORT) || 3000;

if (require.main === module) {
  app.listen(port, '0.0.0.0', () => {
    console.log(`AI Execution Platform listening on port ${port}`);
  });
}

module.exports = app;
