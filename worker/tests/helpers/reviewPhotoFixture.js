import { readFileSync } from 'node:fs';

// A real 8×8 JPEG, including an APP0 segment, generated for these tests.
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8rZpmncMwUEKq/IgUYAAHAHXjk9Sck5Joooo20Q23Jtt3bP/Z', 'base64');

export function reviewMultipart(payload, photos = [new File([JPEG], 'sensitive-name.jpg', { type: 'image/jpeg' })]) {
  const body = new FormData();
  body.append('review', JSON.stringify(payload));
  for (const photo of photos) body.append('photos', photo);
  return body;
}

export function fixtureReviewPhotoStorage(sqlite) {
  sqlite.exec(readFileSync(new URL('../../migrations/0033_review_photos.sql', import.meta.url), 'utf8'));
  const objects = new Map();
  return {
    objects,
    async put(key, bytes, { httpMetadata } = {}) {
      const stored = { bytes: new Uint8Array(bytes).slice(), httpMetadata };
      objects.set(key, stored);
      return { key };
    },
    async get(key) {
      const stored = objects.get(key);
      if (!stored) return null;
      return { body: new Blob([stored.bytes]).stream(), httpMetadata: stored.httpMetadata };
    },
    async delete(key) {
      for (const item of Array.isArray(key) ? key : [key]) objects.delete(item);
    },
  };
}
