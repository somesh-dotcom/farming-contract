import { handleSchedule } from '@vercel/schedules';
import { syncAllMarketPricesToIST } from '../src/istDailyAutomation';

export const POST = handleSchedule(async (metadata) => {
  console.log(
    `🔄 [Vercel Schedule] Running ${metadata.name} (${metadata.executionId}) scheduled at ${metadata.scheduledAt.toISOString()}`
  );
  const result = await syncAllMarketPricesToIST(false);
  console.log('✅ [Vercel Schedule] IST market price sync completed:', result);
});
