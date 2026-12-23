import {count} from './lookup.js';
import assert from 'node:assert/strict';
assert.equal(count([1,2,1],[1,1,2]),5);
assert.equal(count([],[]),0);
