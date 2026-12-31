// Regression coverage for the independent validation gate in train-driving.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { promotionAllowed, validationConfig } from './train-driving.mjs';

test('a score improvement alone cannot promote a policy', () => {
  assert.equal(promotionAllowed({promote:true,improved:true,validation:null}),false);
  assert.equal(promotionAllowed({promote:true,improved:true,validation:{ok:false}}),false);
  assert.equal(promotionAllowed({promote:true,improved:true,validation:{ok:true}}),true);
});

test('promotion still requires --promote and a real improvement', () => {
  assert.equal(promotionAllowed({promote:false,improved:true,validation:{ok:true}}),false);
  assert.equal(promotionAllowed({promote:true,improved:false,validation:{ok:true}}),false);
});

test('each track validates at its full verification duration with its policy env', () => {
  assert.deepEqual(validationConfig('figure'),{seconds:90,policyEnv:'DRIVING_POLICY'});
  assert.deepEqual(validationConfig('ridge'),{seconds:60,policyEnv:'DRIVING_POLICY'});
  assert.deepEqual(validationConfig('playground'),{seconds:90,policyEnv:'DRIVING_PLAYGROUND_POLICY'});
  assert.deepEqual(validationConfig('akina'),{seconds:200,policyEnv:'DRIVING_AKINA_POLICY'});
  assert.equal(validationConfig('unknown'),null);
});
