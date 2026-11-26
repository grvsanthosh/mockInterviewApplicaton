const path = require('path');

async function downloadModel() {
  console.log('Downloading quantized Whisper model for offline bundling...');
  const { pipeline, env } = await import('@huggingface/transformers');
  
  env.cacheDir = path.join(__dirname, 'models');
  env.allowLocalModels = true;

  await pipeline(
    'automatic-speech-recognition',
    'Xenova/whisper-tiny.en',
    {
      dtype: {
        encoder_model: 'q8',
        decoder_model_merged: 'q8'
      },
      device: 'cpu'
    }
  );

  console.log('Model downloaded successfully to ./models');
}

downloadModel().catch((err) => {
  console.error('Failed to download model:', err);
  process.exit(1);
});
