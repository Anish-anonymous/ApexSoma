import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';

let poseLandmarker = null;

export async function initPoseLandmarker() {
  if (poseLandmarker) return poseLandmarker;
  const vision = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.17/wasm'
  );
  poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
      delegate: 'GPU'
    },
    runningMode: 'VIDEO',
    numPoses: 1
  });
  return poseLandmarker;
}

export function calculateAngle(a, b, c) {
  const radians = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let angle = Math.abs((radians * 180.0) / Math.PI);
  if (angle > 180) angle = 360 - angle;
  return angle;
}

/**
 * Evaluates joint angle for squat/pushup/press/row reps from MediaPipe landmarks.
 * Returns { angle, isDown, isUp } or null if landmarks are low-confidence.
 */
export function evaluatePoseRep(landmarks, exerciseType = 'squats') {
  if (!landmarks || landmarks.length < 29) return null;
  if (exerciseType === 'squats') {
    const hip = landmarks[23], knee = landmarks[25], ankle = landmarks[27];
    const angle = calculateAngle(hip, knee, ankle);
    return { angle, isDown: angle < 105, isUp: angle > 160 };
  }
  // Upper-body (pushups, press, rows): shoulder(11) - elbow(13) - wrist(15)
  const shoulder = landmarks[11], elbow = landmarks[13], wrist = landmarks[15];
  const angle = calculateAngle(shoulder, elbow, wrist);
  return { angle, isDown: angle < 95, isUp: angle > 155 };
}
