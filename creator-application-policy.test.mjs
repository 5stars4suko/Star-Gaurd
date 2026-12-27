import test from 'node:test';
import assert from 'node:assert/strict';
import {creatorURL,creatorReviewer,creatorActive} from './creator-application-policy.mjs';
test('normalizes YouTube channel URLs',()=>{
 assert.equal(creatorURL('youtube','https://youtube.com/@FiveStars/'),'https://www.youtube.com/@FiveStars');
 assert.equal(creatorURL('youtube','https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv'),'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv');
 assert.equal(creatorURL('youtube','https://youtube.com/user/FiveStars'),'https://www.youtube.com/user/FiveStars');
});
test('normalizes Twitch channel URLs',()=>assert.equal(creatorURL('twitch','https://twitch.tv/Five_Stars/'),'https://www.twitch.tv/five_stars'));
test('rejects videos, spoofed hosts, credentials, queries, insecure URLs and wrong platforms',()=>{
 for(const url of ['https://youtube.com/watch?v=abc','https://youtu.be/abc','https://youtube.com.evil.test/@FiveStars','https://evil.test/@FiveStars','https://evil.test@youtube.com/@FiveStars','http://youtube.com/@FiveStars','https://youtube.com/@FiveStars?tracking=1','https://youtube.com/@FiveStars#fragment','https://twitch.tv/fivestars','https://youtube.com/@FiveStars/videos'])assert.throws(()=>creatorURL('youtube',url));
 for(const url of ['https://twitch.tv/videos','https://twitch.tv/directory','https://twitch.tv/fivestars/clip/abc','https://twitch.tv.evil.test/fivestars','https://youtube.com/@FiveStars'])assert.throws(()=>creatorURL('twitch',url));
});
test('only configured reviewers may decide and cannot decide their own application',()=>{
 assert.equal(creatorReviewer('staff','applicant',['other','reviewer'],['reviewer']),true);
 assert.equal(creatorReviewer('staff','applicant',['other'],['reviewer']),false);
 assert.equal(creatorReviewer('staff','staff',['reviewer'],['reviewer']),false);
});
test('active states block duplicate submissions until fully decided',()=>assert.deepEqual(creatorActive,['creating','pending','approving']));
