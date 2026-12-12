const fs = require('fs');
const src = fs.readFileSync('D:/mch_crm_full/server/index.js', 'utf8').split('\n');
for (const i of [418, 419, 420, 421, 422, 436, 437, 438, 439, 440, 460, 461, 462, 471, 472, 473]) {
  console.log(i + ': ' + JSON.stringify(src[i - 1]));
}
