import { createHash } from 'node:crypto';

function canonicalEvidence(value, seen = new WeakSet()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Object.is(value, -0)) {
      throw new TypeError('Bitcoin evidence contains a non-canonical number.');
    }
    return value;
  }
  if (typeof value !== 'object') throw new TypeError('Bitcoin evidence contains a non-JSON value.');
  if (seen.has(value)) throw new TypeError('Bitcoin evidence must not contain cycles or repeated object references.');
  seen.add(value);

  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype || Object.hasOwn(value, 'toJSON')) {
      throw new TypeError('Bitcoin evidence must not define custom array serialization.');
    }
    const keys = Reflect.ownKeys(value).filter(key => key !== 'length');
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
      throw new TypeError('Bitcoin evidence arrays must be dense and contain no extra properties.');
    }
    return value.map((item, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw new TypeError('Bitcoin evidence must not contain array accessors.');
      }
      return canonicalEvidence(item, seen);
    });
  }

  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('Bitcoin evidence must use plain JSON objects.');
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors);
  if (keys.includes('toJSON')) throw new TypeError('Bitcoin evidence must not define custom toJSON serialization.');
  if (keys.some(key => typeof key !== 'string')) {
    throw new TypeError('Bitcoin evidence must not contain symbol keys.');
  }
  const result = {};
  for (const key of keys.sort()) {
    const descriptor = descriptors[key];
    if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('Bitcoin evidence must not contain hidden properties or accessors.');
    }
    Object.defineProperty(result, key, {
      value: canonicalEvidence(descriptor.value, seen),
      enumerable: true,
      configurable: true,
      writable: true
    });
  }
  return result;
}

export function bitcoinEvidenceDigest(value) {
  return createHash('sha256').update(JSON.stringify(canonicalEvidence(value))).digest('hex');
}
