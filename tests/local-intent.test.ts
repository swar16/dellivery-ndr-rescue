import assert from 'node:assert/strict';
import test from 'node:test';
import { localIntent } from '../lib/agent/local-intent';

test('offline topic suggestions tolerate ordinary phrasing and punctuation', () => {
  assert.equal(localIntent('Could someone please call me back?'), 'human');
  assert.equal(localIntent('Can you correct the street number?'), 'address');
  assert.equal(localIntent('I would like a different delivery time.'), 'reschedule');
  assert.equal(localIntent('Could I pay for this with a debit card?'), 'prepaid');
});

test('the classifier retains Hindi and Tamil combining marks and Hinglish words', () => {
  assert.equal(localIntent('Mujhe kisi se baat karni hai.'), 'human');
  assert.equal(localIntent('गली गलत है।'), 'address');
  assert.equal(localIntent('வேறு நாளில் வாருங்கள்!'), 'reschedule');
});

test('unclear, competing, negative and unrelated requests abstain', () => {
  for (const text of [
    'Can you change it?',
    'Yes please',
    'time time time',
    'Maybe?',
    'STOP',
    'I don’t want a different time',
    'Please do not change the location',
    'Kisi se baat nahi karni',
    'कार्ड से भुगतान मत करो',
    'வேறு நாளில் வாருங்கள் வேண்டாம்',
    'change location or change time',
    'Please return my debit card',
    'What’s the score today?',
    'Can you explain the debit card annual interest rate?',
  ])
    assert.equal(localIntent(text), undefined, text);
});
