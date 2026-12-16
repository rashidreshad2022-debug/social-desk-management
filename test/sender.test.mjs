import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSender, recipientName } from '../lib/emailquery.mjs';

const boxes = [
  { id: 'g', label: 'Gmail', address: 'owner.sample@gmail.com' },
  { id: 'o', label: 'Office', address: 'office@northline.example' },
  { id: 'p', label: 'Personal', address: 'reza@home.example' },
];

test('the mailbox to send from is taken from what the person said', () => {
  assert.equal(pickSender('Email Sara from my office email about Monday', boxes), 'o');
  assert.equal(pickSender('email pat at home dot com from my personal address', boxes), 'p');
  assert.equal(pickSender('send it from gmail to ali@shop.example', boxes), 'g');
  assert.equal(pickSender('از ایمیل شخصی من به ali at shop dot com بنویس', boxes), 'p');
  assert.equal(pickSender('از ایمیل دفتری به سارا بنویس', boxes), 'o');
  assert.equal(pickSender('from reza@home.example tell Sara we are late', boxes), 'p');
  // The recipient's address never chooses the sender; nothing said means no choice.
  assert.equal(pickSender('email info at office dot com about the blinds', boxes), null);
  assert.equal(pickSender('Thank Sara for the meeting', boxes), null);
});

test('a recipient named without an address is recognised', () => {
  assert.equal(recipientName('Email Sara Ahmadi about the contract'), 'Sara Ahmadi');
  assert.equal(recipientName('write to Pat: measuring is Tuesday'), 'Pat');
  assert.equal(recipientName('به علی بنویس که فردا میایم'), 'علی');
  assert.equal(recipientName('thank them for the meeting'), '');
});
