// Audio is measured in seconds. A summary includes every part and automatic retry.
export const dailyDemoLimits = Object.freeze({dictation: 600, transcription: 600, summaries: 10, openrouter: 10});

export const demoLimitMessages = {
  deepgram: {
    ru: 'На эту запись не хватает бесплатных минут. Лимит обновится в 00:00 UTC. Свой ключ для распознавания речи можно добавить на телефоне.',
    en: 'There is not enough free audio time left for this recording. The allowance resets at 00:00 UTC. You can add your own speech recognition key on your phone.',
    fr: 'Le temps audio gratuit restant est insuffisant pour cet enregistrement. Le quota se renouvelle à 00:00 UTC. Vous pouvez ajouter votre clé de reconnaissance vocale sur votre téléphone.'
  },
  summaries: {
    ru: 'Сегодня использованы все 10 демо-сводок. Новые сводки будут доступны в 00:00 UTC.',
    en: 'All 10 demo summaries for today have been used. The allowance resets at 00:00 UTC.',
    fr: 'Les 10 synthèses de démo du jour ont été utilisées. Le quota se renouvelle à 00:00 UTC.'
  },
  shared: {
    ru: 'Общий бюджет демо исчерпан. Учебные чаты и медиа по-прежнему доступны.',
    en: 'The shared demo budget has been reached. Sample chats and media are still available.',
    fr: 'Le budget commun de la démo est épuisé. Les discussions et médias de démonstration restent accessibles.'
  },
  openrouter: {
    ru: 'Бесплатные ИИ-запросы на сегодня закончились. Лимит обновится в 00:00 UTC. Свой ключ для ИИ-сервиса можно добавить на телефоне.',
    en: 'You have used today’s free AI requests. The allowance resets at 00:00 UTC. You can add your own AI service key on your phone.',
    fr: 'Vous avez utilisé vos requêtes IA gratuites du jour. Le quota se renouvelle à 00:00 UTC. Vous pouvez ajouter votre clé du service d’IA sur votre téléphone.'
  }
};
