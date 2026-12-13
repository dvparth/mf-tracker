const { generateApiKey } = require('../src/auth/consumerAuth');

process.stdout.write(`${generateApiKey()}\n`);
