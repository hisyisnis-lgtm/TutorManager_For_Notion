import { getDatabase } from './notionClient.js';
import { CLASSES_DB } from './classes.js';
import { CLASS_TYPES_DB } from './classTypes.js';
import { checkSpecialClassScheduleSchema } from '../../../worker/lib/specialClassScheduleSchema.js';

export async function checkSpecialScheduleSetup() {
  const [calendar, catalog] = await Promise.all([getDatabase(CLASSES_DB), getDatabase(CLASS_TYPES_DB)]);
  return checkSpecialClassScheduleSchema(calendar, catalog).ok;
}
