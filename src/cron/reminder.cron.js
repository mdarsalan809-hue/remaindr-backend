const cron = require('node-cron');
const { Queue } = require('bullmq');
const prisma = require('../services/prisma.service');
const redisConnection = require('../config/redis');
const { scheduleReminderJob } = require('../services/reminder.scheduler');

const whatsappQueue = new Queue('whatsapp-messages', {
  connection: redisConnection,
});

const MAX_CRON_RETRIES = 3;

let isScanRunning = false;

const isPermanentWhatsAppError = (errorMessage = '') => {
  const permanentErrors = [
    '(#131030)',
    'Recipient phone number not in allowed list',
    '(#132000)',
    'Number of parameters does not match the expected number of params',
    '(#132001)',
    'Template name does not exist in the translation',
    'Authentication Error',
  ];

  return permanentErrors.some((error) =>
    errorMessage.includes(error)
  );
};

const scanMissedReminders = async () => {
  if (isScanRunning) {
    console.log(
      '[CRON] Previous scan still running, skipping'
    );
    return;
  }

  isScanRunning = true;

  console.log('[CRON] scan started');

  try {
    const now = new Date();

    const reminders = await prisma.reminder.findMany({
      where: {
        followUpDate: {
          lte: now,
        },
        sentAt: null,
        status: 'PENDING',
      },
      include: {
        customer: true,
      },
      orderBy: {
        followUpDate: 'asc',
      },
      take: 50,
    });

    if (reminders.length === 0) {
      console.log('[CRON] no missed reminders');
      return;
    }

    for (const reminder of reminders) {
      try {
        /*
         * Safety limit for cron recovery.
         */
        if (reminder.attemptCount >= MAX_CRON_RETRIES) {
          console.warn(
            `[CRON] Retry limit reached, marking reminder as MISSED: ${reminder.id}`
          );

          await prisma.reminder.update({
            where: {
              id: reminder.id,
            },
            data: {
              status: 'MISSED',
              lastError:
                reminder.lastError ||
                'Maximum retry limit reached by reminder safety net',
            },
          });

          continue;
        }

        if (reminder.jobId) {
          const existingJob = await whatsappQueue.getJob(
            reminder.jobId
          );

          if (existingJob) {
            const state = await existingJob.getState();

            /*
             * Job is still alive.
             */
            if (
              state === 'waiting' ||
              state === 'delayed' ||
              state === 'active'
            ) {
              console.log(
                `[CRON] Existing BullMQ job is ${state}, skipping: ${reminder.id}`
              );

              continue;
            }

            /*
             * Completed job should have already updated
             * the reminder.
             */
            if (state === 'completed') {
              console.warn(
                `[CRON] BullMQ job completed but reminder is still pending: ${reminder.id}`
              );

              continue;
            }

            /*
             * Failed job.
             */
            if (state === 'failed') {
              const failedReason =
                existingJob.failedReason ||
                reminder.lastError ||
                'WhatsApp job failed';

              console.warn(
                `[CRON] Existing job failed: ${reminder.id} | ${failedReason}`
              );

              /*
               * Permanent WhatsApp errors must never be
               * recovered by cron.
               */
              if (
                isPermanentWhatsAppError(
                  failedReason
                )
              ) {
                console.warn(
                  `[CRON] Permanent WhatsApp error, marking reminder as MISSED: ${reminder.id}`
                );

                await prisma.reminder.update({
                  where: {
                    id: reminder.id,
                  },
                  data: {
                    status: 'MISSED',
                    lastError: failedReason,
                  },
                });

                continue;
              }

              /*
               * Temporary failed job:
               * remove old BullMQ job before re-queueing.
               */
              await existingJob.remove();

              await prisma.reminder.update({
                where: {
                  id: reminder.id,
                },
                data: {
                  lastError: failedReason,
                },
              });

              console.log(
                `[CRON] Failed job removed, attempting recovery: ${reminder.id}`
              );
            }
          } else {
            /*
             * DB contains a jobId but BullMQ no longer
             * has the job.
             */
            console.log(
              `[CRON] BullMQ job missing, re-queueing reminder: ${reminder.id}`
            );
          }
        }

        const job = await scheduleReminderJob({
          reminder,
          customer: reminder.customer,
        });

        console.log(
          `[CRON] missed reminder queued: ${reminder.id} | job: ${job.id}`
        );
      } catch (error) {
        console.error(
          `[CRON] failed to queue reminder ${reminder.id}: ${error.message}`
        );

        try {
          const nextAttemptCount =
            reminder.attemptCount + 1;

          const permanentError =
            isPermanentWhatsAppError(
              error.message
            );

          await prisma.reminder.update({
            where: {
              id: reminder.id,
            },
            data: {
              attemptCount: nextAttemptCount,
              lastError: error.message,
              ...(permanentError ||
              nextAttemptCount >= MAX_CRON_RETRIES
                ? {
                    status: 'MISSED',
                  }
                : {}),
            },
          });
        } catch (dbError) {
          console.error(
            `[CRON] failed to save error for ${reminder.id}: ${dbError.message}`
          );
        }
      }
    }
  } catch (error) {
    console.error(
      '[CRON] scan failed:',
      error
    );
  } finally {
    isScanRunning = false;
  }
};

cron.schedule(
  '* * * * *',
  scanMissedReminders
);

console.log(
  '⏰ Reminder safety-net cron started'
);

module.exports = {
  scanMissedReminders,
};