import {test} from 'node:test';
import assert from 'node:assert/strict';
import {castProfile} from '../public/cast-profile.mjs';
test('all nine profiles have requested fps and resolution',()=>{for(const h of [720,1080,2160]) for(const f of [24,30,60]){const p=castProfile(h,f);assert.equal(p.height,h);assert.equal(p.fps,f);assert.ok(p.maxBitrate>0)}});
test('60 fps gets higher ceilings without changing 30 fps',()=>{assert.equal(castProfile(1080,60).maxBitrate,16000000);assert.equal(castProfile(2160,60).maxBitrate,38400000);assert.equal(castProfile(1080,30).maxBitrate,10000000);assert.throws(()=>castProfile(1080,120));});
