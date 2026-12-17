/** 접힌 머리줄에 겹쳐 세울 얼굴. 활동 중인 사람이 뒤로 가려지면 마지막 자리로 불러낸다. */
export function stackFaces<T>(members: readonly T[], active: (m: T) => boolean, max: number): { faces: T[]; more: number; top: number } {
  const faces = members.slice(0, max);
  if (!faces.some(active)) {
    const hidden = members.slice(max).find(active);
    if (hidden) faces[faces.length - 1] = hidden;
  }
  const speaking = faces.findIndex(active);
  return { faces, more: members.length - faces.length, top: speaking < 0 ? faces.length - 1 : speaking };
}
