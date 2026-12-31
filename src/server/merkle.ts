import crypto from 'node:crypto';

/**
 * Domain-separated SHA-256 Merkle tree (promote-up odd-node rule).
 *
 * - Leaf hash:     SHA-256( 0x00 || raw_32_bytes(event_hash) )
 * - Internal node: SHA-256( 0x01 || raw_32_bytes(left) || raw_32_bytes(right) )
 * - Odd leaf rule: A lone trailing node at any level is promoted unmodified to
 *                  the next level (avoids duplicate-last-leaf ambiguity).
 */
export const MERKLE_CONSTRUCTION_ID = 'sha256-domain-separated-promote-v1';

const LEAF_PREFIX = Buffer.from([0x00]);
const NODE_PREFIX = Buffer.from([0x01]);
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

export interface MerkleProofStep {
  sibling: string;
  position: 'left' | 'right';
}

export interface MerkleInclusionProof {
  leafIndex: number;
  leafHash: string;
  eventHash: string;
  eventCount: number;
  root: string;
  proof: MerkleProofStep[];
}

function hexToDigestBytes(hex: string, label: string): Buffer {
  if (!SHA256_HEX_REGEX.test(hex)) {
    throw new Error(`Invalid ${label}: expected 64-character lowercase SHA-256 hex.`);
  }
  return Buffer.from(hex, 'hex');
}

export function hashMerkleLeaf(eventHashHex: string): string {
  const bytes = hexToDigestBytes(eventHashHex, 'event hash');
  return crypto.createHash('sha256').update(LEAF_PREFIX).update(bytes).digest('hex');
}

export function hashMerkleInternal(leftHex: string, rightHex: string): string {
  const left = hexToDigestBytes(leftHex, 'left node hash');
  const right = hexToDigestBytes(rightHex, 'right node hash');
  return crypto
    .createHash('sha256')
    .update(NODE_PREFIX)
    .update(left)
    .update(right)
    .digest('hex');
}

function buildLevels(eventHashes: string[]): string[][] {
  if (eventHashes.length === 0) {
    throw new Error('Cannot build Merkle tree from an empty event list.');
  }
  const levels: string[][] = [eventHashes.map((h) => hashMerkleLeaf(h))];
  let current = levels[0];
  while (current.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < current.length; i += 2) {
      if (i + 1 < current.length) {
        next.push(hashMerkleInternal(current[i], current[i + 1]));
      } else {
        // Odd-leaf promote-up rule (no duplicate leaf hashing)
        next.push(current[i]);
      }
    }
    levels.push(next);
    current = next;
  }
  return levels;
}

export function computeMerkleRoot(eventHashes: string[]): string {
  const levels = buildLevels(eventHashes);
  return levels[levels.length - 1][0];
}

export function generateMerkleProof(
  eventHashes: string[],
  leafIndex: number,
): MerkleInclusionProof {
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= eventHashes.length) {
    throw new RangeError(`leafIndex ${leafIndex} out of bounds for ${eventHashes.length} events.`);
  }
  const levels = buildLevels(eventHashes);
  const proof: MerkleProofStep[] = [];
  let idx = leafIndex;

  for (let levelIdx = 0; levelIdx < levels.length - 1; levelIdx += 1) {
    const level = levels[levelIdx];
    const isRightChild = idx % 2 === 1;
    if (isRightChild) {
      proof.push({ sibling: level[idx - 1], position: 'left' });
    } else if (idx + 1 < level.length) {
      proof.push({ sibling: level[idx + 1], position: 'right' });
    }
    // If idx is an odd trailing node promoted up, no sibling step is emitted for this level.
    idx = Math.floor(idx / 2);
  }

  return {
    leafIndex,
    leafHash: levels[0][leafIndex],
    eventHash: eventHashes[leafIndex],
    eventCount: eventHashes.length,
    root: levels[levels.length - 1][0],
    proof,
  };
}

export function verifyMerkleProof(
  eventHash: string,
  proof: MerkleProofStep[],
  expectedRoot: string,
): boolean {
  if (!SHA256_HEX_REGEX.test(eventHash) || !SHA256_HEX_REGEX.test(expectedRoot)) {
    return false;
  }
  let current: string;
  try {
    current = hashMerkleLeaf(eventHash);
    for (const step of proof) {
      if (!step || !SHA256_HEX_REGEX.test(step.sibling)) {
        return false;
      }
      if (step.position === 'left') {
        current = hashMerkleInternal(step.sibling, current);
      } else if (step.position === 'right') {
        current = hashMerkleInternal(current, step.sibling);
      } else {
        return false;
      }
    }
  } catch {
    return false;
  }
  return current === expectedRoot;
}
