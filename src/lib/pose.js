let poseLandmarker = null;

export async function initPoseLandmarker() {
  if (poseLandmarker) return poseLandmarker;
  const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm'
  );
  const modelAssetPath =
    'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
  try {
    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 1
    });
  } catch (_) {
    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath, delegate: 'CPU' },
      runningMode: 'VIDEO',
      numPoses: 1
    });
  }
  return poseLandmarker;
}

export function calculateAngle(a, b, c) {
  const radians = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let angle = Math.abs((radians * 180.0) / Math.PI);
  if (angle > 180) angle = 360 - angle;
  return angle;
}

function isLandmarkVisible(landmark, minVisibility = 0.5) {
  return Boolean(landmark)
    && Number.isFinite(landmark.x)
    && Number.isFinite(landmark.y)
    && (landmark.visibility === undefined || landmark.visibility >= minVisibility);
}

/**
 * Evaluates joint angle for squat/pushup/press/row reps from MediaPipe landmarks.
 * Returns { angle, isDown, isUp } or null if landmarks are low-confidence.
 */
export function evaluatePoseRep(landmarks, exerciseType = 'squats') {
  if (!landmarks || landmarks.length < 29) return null;
  if (exerciseType === 'squats') {
    const hip = landmarks[23], knee = landmarks[25], ankle = landmarks[27];
    if (!isLandmarkVisible(hip) || !isLandmarkVisible(knee) || !isLandmarkVisible(ankle)) return null;
    const angle = calculateAngle(hip, knee, ankle);
    return { angle, isDown: angle < 105, isUp: angle > 160 };
  }
  // Upper-body (pushups, press, rows): shoulder(11) - elbow(13) - wrist(15)
  const shoulder = landmarks[11], elbow = landmarks[13], wrist = landmarks[15];
  if (!isLandmarkVisible(shoulder) || !isLandmarkVisible(elbow) || !isLandmarkVisible(wrist)) return null;
  const angle = calculateAngle(shoulder, elbow, wrist);
  return { angle, isDown: angle < 95, isUp: angle > 155 };
}
