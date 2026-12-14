import test from 'node:test';
import assert from 'node:assert/strict';
import {applyProposal} from './market-proposal.mjs';
const d=()=>({brands:{Ebike:{Gazelle:1.05},Stadsfiets:{Batavus:.9}},valuation:{brand_risk:{},curves:{Ebike:[.85,.75]}},types:[{type:'Ebike'}]});
const p=(changes,notices=[])=>({schema:'fiets-service-id-voorstel-v1',status:'review_required',changes,notices});
const c=(extra={})=>({type:'Ebike',name:'Gazelle',old_factor:1.05,old_risk:1,factor:1,risk:.9,source:'Openbare bron ter beoordeling',...extra});
test('existing factor, risk and unrelated data',()=>{const before=d(),r=applyProposal(before,p([c()]));assert.equal(r.data.brands.Ebike.Gazelle,1);assert.equal(r.data.valuation.brand_risk.Ebike.Gazelle,.9);assert.deepEqual(r.data.brands.Stadsfiets,before.brands.Stadsfiets);assert.deepEqual(r.data.valuation.curves,before.valuation.curves);assert.equal(before.brands.Ebike.Gazelle,1.05)});
test('new brand',()=>{const r=applyProposal(d(),p([c({name:'Testmerk',old_factor:null,old_risk:null})]));assert.equal(r.data.brands.Ebike.Testmerk,1)});
test('stale proposal rejected',()=>assert.throws(()=>applyProposal(d(),p([c({old_factor:.8})])),/Verouderd/));
test('invalid input rejected',()=>{for(const x of [c({type:'unknown'}),c({factor:2}),c({risk:1.1}),c({name:'__proto__'}),c({source:'fictieve demowaarde'}),c({name:'gazelle'})])assert.throws(()=>applyProposal(d(),p([x])))});
test('duplicates, notices, no-op rejected',()=>{assert.throws(()=>applyProposal(d(),p([c(),c()])));assert.throws(()=>applyProposal(d(),p([c()],[{title:'Test'}])));assert.throws(()=>applyProposal(d(),p([c({factor:1.05,risk:1})])))});
test('risk reset',()=>{const before=d();before.valuation.brand_risk={Ebike:{Gazelle:.9}};const r=applyProposal(before,p([c({old_risk:.9,risk:1})]));assert.equal(r.data.valuation.brand_risk.Ebike.Gazelle,undefined)});

test('append valuation history without changing prior entries',()=>{const before=d();before.valuation.brand_history=[{name:'Oude vermelding',source:'Historische bron'}];const r=applyProposal(before,p([c()]),{prepared_at:'2026-12-14T12:00:00Z',run_id:'12345'});assert.deepEqual(r.data.valuation.brand_history[0],before.valuation.brand_history[0]);assert.equal(before.valuation.brand_history.length,1);const entry=r.data.valuation.brand_history[1];assert.equal(entry.old_factor,1.05);assert.equal(entry.factor,1);assert.equal(entry.risk,.9);assert.equal(entry.run_id,'12345');assert.equal(entry.prepared_at,'2026-12-14T12:00:00Z')});
test('malformed history rejected',()=>{const before=d();before.valuation.brand_history={};assert.throws(()=>applyProposal(before,p([c()])),/historie/)});
