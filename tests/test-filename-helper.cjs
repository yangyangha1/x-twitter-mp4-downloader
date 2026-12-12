const assert = require('node:assert/strict');
const { requestedFilename } = require('../chrome-filename-helper/background.js');
const video = 'https://video.twimg.com/id/server.mp4?tag=1';
const photo = 'https://pbs.twimg.com/media/a?format=jpg&name=orig';
const path = '测试用户@author-中文正文-1.mp4';
const make = (url, name) => ({
  byExtensionId: 'dhdgffkkebhmkfjojejmpbldmpobfkfo',
  url: url + '#xdl-filename=' + encodeURIComponent(name), finalUrl: url
});
assert.equal(requestedFilename(make(video, path)), path);
assert.equal(requestedFilename(make(photo, '测试用户@author-中文正文-2.jpg')), '测试用户@author-中文正文-2.jpg');
for (const input of [
  make(video, '../' + path), make(video, '测试用户@author-不匹配.jpg'),
  make(photo, path), make(video, '作者@author-' + '长'.repeat(80) + '.mp4'),
  make('https://video.twimg.com.example.org/file.mp4', path),
  { ...make(video, path), byExtensionId: 'different-extension' },
  { ...make(video, path), url: video },
  { ...make(video, path), finalUrl: 'https://bad.example/new.mp4' },
  { ...make(video, path), url: video + '#xdl-filename=%GG' }
]) assert.equal(requestedFilename(input), null);
console.log('PASS: scoped Chrome filename override');
