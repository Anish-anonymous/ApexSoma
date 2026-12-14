export const WORLD_FOODS = [
  { name: 'Chicken Biryani (1 plate / 350g)', cuisine: 'Indian', kcal: 540, pro: 28, carb: 62, fat: 19 },
  { name: 'Dal Tadka + 2 Whole Wheat Rotis', cuisine: 'Indian', kcal: 410, pro: 16, carb: 64, fat: 10 },
  { name: 'Masala Dosa + Sambar', cuisine: 'Indian', kcal: 380, pro: 10, carb: 58, fat: 12 },
  { name: 'Paneer & Moong Dal Chilla (2 pcs)', cuisine: 'Indian', kcal: 390, pro: 28, carb: 36, fat: 14 },
  { name: 'Soya Chunks Pulao + Low-Fat Curd', cuisine: 'Indian', kcal: 440, pro: 36, carb: 48, fat: 9 },
  { name: 'Grilled Salmon + Quinoa + Asparagus', cuisine: 'Mediterranean', kcal: 510, pro: 40, carb: 36, fat: 22 },
  { name: 'Chicken Shawarma Wrap (Whole Wheat)', cuisine: 'Middle Eastern', kcal: 480, pro: 34, carb: 44, fat: 18 },
  { name: 'Salmon Sushi Roll (8 pcs)', cuisine: 'Japanese', kcal: 360, pro: 18, carb: 48, fat: 10 },
  { name: 'Chicken Burrito Bowl (Beans + Salsa)', cuisine: 'Mexican', kcal: 510, pro: 38, carb: 54, fat: 15 },
  { name: 'Avocado Toast + 2 Poached Eggs', cuisine: 'Western', kcal: 410, pro: 19, carb: 32, fat: 23 },
  { name: 'Oatmeal + Whey Protein + Banana', cuisine: 'Global', kcal: 420, pro: 32, carb: 56, fat: 7 },
  { name: 'Greek Yogurt (200g) + Whey + Chia', cuisine: 'Global', kcal: 310, pro: 38, carb: 16, fat: 8 }
];

export const GOAL_WORKOUT_PLANS = {
  recomp: [
    {
      day: 'Day 1', title: 'Upper Chest, Back & Posture',
      focus: 'Builds upper-chest shelf & V-taper to visually tighten torso.',
      gym: [
        { id: 'r1_1', name: 'Incline Dumbbell Press', sets: '4 x 8-10', note: '30-deg bench; upper chest', homeSub: 'Decline Pushups (4 x 12)' },
        { id: 'r1_2', name: 'Lat Pulldown (Wide Grip)', sets: '4 x 10-12', note: 'Pull elbows to pockets', homeSub: 'Doorframe Towel Rows (4 x 12)' },
        { id: 'r1_3', name: 'Seated Cable Row', sets: '3 x 10-12', note: 'Squeeze shoulder blades', homeSub: 'Backpack Bent-Over Rows (3 x 15)' },
        { id: 'r1_4', name: 'Incline Treadmill Walk', sets: '15 min', note: 'Steady Zone 2 fat burn', homeSub: 'Brisk Outdoor Walk (15 min)' }
      ],
      home: [
        { id: 'rh1_1', name: 'Decline Pushups', sets: '4 x 12', note: 'Feet on chair for upper chest' },
        { id: 'rh1_2', name: 'Backpack Bent-Over Rows', sets: '4 x 15', note: 'Load backpack with books' },
        { id: 'rh1_3', name: 'Pike Shoulder Pushups', sets: '3 x 10', note: 'Controlled tempo' },
        { id: 'rh1_4', name: 'Brisk Walk / March', sets: '15 min', note: 'Zone 2 finisher' }
      ]
    },
    {
      day: 'Day 2', title: 'Legs, Glutes & Core Bracing',
      focus: 'Largest muscles = biggest insulin-sensitivity boost.',
      gym: [
        { id: 'r2_1', name: 'Goblet Squat / Leg Press', sets: '4 x 10-12', note: 'Controlled depth', homeSub: 'Tempo Squats (4 x 15)' },
        { id: 'r2_2', name: 'Dumbbell Romanian Deadlift', sets: '3 x 10-12', note: 'Hamstrings & glutes', homeSub: 'Single-Leg Backpack RDL (3 x 12)' },
        { id: 'r2_3', name: 'Forearm Plank + Deadbug', sets: '3 x 45s', note: 'Deep core bracing', homeSub: 'Forearm Plank + Deadbug (3 x 45s)' }
      ],
      home: [
        { id: 'rh2_1', name: 'Tempo Squats (3s down)', sets: '4 x 15', note: 'Slow eccentric' },
        { id: 'rh2_2', name: 'Glute Bridges', sets: '3 x 15', note: 'Pause 2s at top' },
        { id: 'rh2_3', name: 'Forearm Plank + Deadbug', sets: '3 x 45s', note: 'Deep core bracing' }
      ]
    },
    {
      day: 'Day 3', title: 'Conditioning & Movement',
      focus: 'A moderate conditioning session with a conversational pace option.',
      gym: [
        { id: 'r3_1', name: 'Kettlebell or Dumbbell Swings', sets: '3 x 12', note: 'Practice a controlled hip hinge', homeSub: 'Loaded Backpack Hip Hinge (3 x 12)' },
        { id: 'r3_2', name: 'Farmer Carry', sets: '3 x 30m', note: 'Walk tall and steady', homeSub: 'Suitcase Carry (3 x 30m/side)' },
        { id: 'r3_3', name: 'Incline Walk', sets: '20 min', note: 'Comfortable conversational pace', homeSub: 'Outdoor Brisk Walk (20 min)' }
      ],
      home: [
        { id: 'rh3_1', name: 'Step-Back March', sets: '4 x 40s', note: 'Choose a comfortable pace' },
        { id: 'rh3_2', name: 'Pushup-to-Shoulder Tap', sets: '3 x 8/side', note: 'Use an incline if needed' },
        { id: 'rh3_3', name: 'Outdoor Brisk Walk', sets: '20 min', note: 'Comfortable conversational pace' }
      ]
    },
    {
      day: 'Day 4', title: 'Full-Body Strength',
      focus: 'A balanced session to practice the main movement patterns.',
      gym: [
        { id: 'r4_1', name: 'Flat Dumbbell Bench Press', sets: '3 x 8-10', note: 'Use a controlled range', homeSub: 'Standard Pushups (3 x 8-12)' },
        { id: 'r4_2', name: 'One-Arm Dumbbell Row', sets: '3 x 10/side', note: 'Keep your torso stable', homeSub: 'Backpack Row (3 x 12/side)' },
        { id: 'r4_3', name: 'Dumbbell Shoulder Press', sets: '3 x 8-10', note: 'Use a comfortable load', homeSub: 'Pike Pushups (3 x 6-10)' }
      ],
      home: [
        { id: 'rh4_1', name: 'Standard Pushups', sets: '3 x 8-12', note: 'Modify with an incline as needed' },
        { id: 'rh4_2', name: 'Backpack Row', sets: '3 x 12', note: 'Move with control' },
        { id: 'rh4_3', name: 'Pike Pushups', sets: '3 x 6-10', note: 'Choose a comfortable range' }
      ]
    }
  ],
  hypertrophy: [
    {
      day: 'Day 1', title: 'Chest & Triceps Hypertrophy',
      focus: 'Progressive volume with controlled 2-sec negatives.',
      gym: [
        { id: 'h1_1', name: 'Incline Dumbbell Press', sets: '4 x 10', note: 'Upper chest stretch', homeSub: 'Decline Pushups (4 x 15)' },
        { id: 'h1_2', name: 'Flat Bench Press', sets: '4 x 8-10', note: 'Mid-chest thickness', homeSub: 'Slow Tempo Pushups (4 x 12)' },
        { id: 'h1_3', name: 'Overhead Tricep Extension', sets: '3 x 12', note: 'Long-head stretch', homeSub: 'Diamond Pushups + Dips (3 x 12)' }
      ],
      home: [
        { id: 'hh1_1', name: 'Decline Pushups', sets: '4 x 15', note: 'Upper chest' },
        { id: 'hh1_2', name: 'Diamond Pushups', sets: '3 x 12', note: 'Inner chest & triceps' }
      ]
    },
    {
      day: 'Day 2', title: 'Back & Biceps',
      focus: 'Pulling volume for the upper back and arms.',
      gym: [
        { id: 'h2_1', name: 'Lat Pulldown', sets: '4 x 8-12', note: 'Use a controlled pull', homeSub: 'Backpack Row (4 x 12)' },
        { id: 'h2_2', name: 'Chest-Supported Row', sets: '3 x 10-12', note: 'Pause briefly at the top', homeSub: 'Bent-Over Backpack Row (3 x 12)' },
        { id: 'h2_3', name: 'Dumbbell Curl', sets: '3 x 10-12', note: 'Avoid swinging', homeSub: 'Backpack Curl (3 x 12)' }
      ],
      home: [
        { id: 'hh2_1', name: 'Backpack Row', sets: '4 x 12', note: 'Pause at the top' },
        { id: 'hh2_2', name: 'Prone Y-T-W Raises', sets: '3 x 10', note: 'Move with control' },
        { id: 'hh2_3', name: 'Backpack Curl', sets: '3 x 12', note: 'Avoid swinging' }
      ]
    },
    {
      day: 'Day 3', title: 'Legs & Calves',
      focus: 'Lower-body volume with a stable, comfortable range.',
      gym: [
        { id: 'h3_1', name: 'Goblet Squat', sets: '4 x 8-12', note: 'Use a depth you can control', homeSub: 'Split Squat (4 x 8/leg)' },
        { id: 'h3_2', name: 'Leg Curl', sets: '3 x 10-12', note: 'Control both directions', homeSub: 'Glute Bridge (3 x 15)' },
        { id: 'h3_3', name: 'Standing Calf Raise', sets: '3 x 12-15', note: 'Pause at the top', homeSub: 'Calf Raise on Step (3 x 12)' }
      ],
      home: [
        { id: 'hh3_1', name: 'Split Squat', sets: '4 x 8/leg', note: 'Use support for balance if needed' },
        { id: 'hh3_2', name: 'Glute Bridge', sets: '3 x 15', note: 'Pause at the top' },
        { id: 'hh3_3', name: 'Calf Raise on Step', sets: '3 x 12', note: 'Use a stable step' }
      ]
    },
    {
      day: 'Day 4', title: 'Shoulders & Core',
      focus: 'Moderate shoulder and trunk work with controlled movement.',
      gym: [
        { id: 'h4_1', name: 'Seated Dumbbell Shoulder Press', sets: '3 x 8-10', note: 'Choose a comfortable range', homeSub: 'Pike Pushup (3 x 8)' },
        { id: 'h4_2', name: 'Cable Lateral Raise', sets: '3 x 12-15', note: 'Use a light, controlled load', homeSub: 'Bottle Lateral Raise (3 x 12)' },
        { id: 'h4_3', name: 'Cable Crunch', sets: '3 x 10-12', note: 'Move without pulling on your neck', homeSub: 'Dead Bug (3 x 10/side)' }
      ],
      home: [
        { id: 'hh4_1', name: 'Pike Pushup', sets: '3 x 8', note: 'Modify the range as needed' },
        { id: 'hh4_2', name: 'Bottle Lateral Raise', sets: '3 x 12', note: 'Use a light load' },
        { id: 'hh4_3', name: 'Dead Bug', sets: '3 x 10/side', note: 'Keep a steady pace' }
      ]
    }
  ],
  strength: [
    {
      day: 'Day 1', title: 'Heavy Push & Pull Strength',
      focus: 'Low-rep compound overload with 90–120s rest.',
      gym: [
        { id: 's1_1', name: 'Barbell Bench Press', sets: '5 x 5', note: 'Progressive overload', homeSub: 'Weighted Deficit Pushups (5 x 8)' },
        { id: 's1_2', name: 'Barbell Back Squat', sets: '5 x 5', note: 'Break parallel', homeSub: 'Pistol Squat Progression (5 x 6/leg)' }
      ],
      home: [
        { id: 'sh1_1', name: 'Weighted Deficit Pushups', sets: '5 x 8', note: 'Books for depth' },
        { id: 'sh1_2', name: 'Bulgarian Split Squats', sets: '4 x 8/leg', note: 'Loaded backpack' }
      ]
    },
    {
      day: 'Day 2', title: 'Squat & Hinge',
      focus: 'Practice lower-body strength with a stable setup.',
      gym: [
        { id: 's2_1', name: 'Barbell Back Squat', sets: '4 x 5', note: 'Use a load you can control', homeSub: 'Split Squat (4 x 8/leg)' },
        { id: 's2_2', name: 'Romanian Deadlift', sets: '3 x 6-8', note: 'Keep the movement controlled', homeSub: 'Backpack Hip Hinge (3 x 10)' },
        { id: 's2_3', name: 'Plank', sets: '3 x 30-45s', note: 'Breathe steadily', homeSub: 'Dead Bug (3 x 10/side)' }
      ],
      home: [
        { id: 'sh2_1', name: 'Split Squat', sets: '4 x 8/leg', note: 'Use support if needed' },
        { id: 'sh2_2', name: 'Backpack Hip Hinge', sets: '3 x 10', note: 'Keep the load close' },
        { id: 'sh2_3', name: 'Dead Bug', sets: '3 x 10/side', note: 'Breathe steadily' }
      ]
    },
    {
      day: 'Day 3', title: 'Pull & Carry',
      focus: 'Back, grip, and trunk strength.',
      gym: [
        { id: 's3_1', name: 'Trap-Bar Deadlift', sets: '3 x 5', note: 'Start with a manageable load', homeSub: 'Glute Bridge (3 x 12)' },
        { id: 's3_2', name: 'Barbell Row', sets: '4 x 6', note: 'Keep your torso braced', homeSub: 'Backpack Row (4 x 10)' },
        { id: 's3_3', name: 'Farmer Carry', sets: '3 x 30m', note: 'Walk tall', homeSub: 'Suitcase Hold (3 x 30s/side)' }
      ],
      home: [
        { id: 'sh3_1', name: 'Glute Bridge', sets: '3 x 12', note: 'Pause at the top' },
        { id: 'sh3_2', name: 'Backpack Row', sets: '4 x 10', note: 'Keep the movement controlled' },
        { id: 'sh3_3', name: 'Suitcase Hold', sets: '3 x 30s/side', note: 'Stand tall and steady' }
      ]
    },
    {
      day: 'Day 4', title: 'Technique & Accessories',
      focus: 'Moderate accessory work; keep repetitions smooth and controlled.',
      gym: [
        { id: 's4_1', name: 'Incline Dumbbell Press', sets: '3 x 8', note: 'Use a comfortable load', homeSub: 'Incline Pushup (3 x 10)' },
        { id: 's4_2', name: 'Chin-Up or Assisted Pulldown', sets: '3 x 6-8', note: 'Use assistance as needed', homeSub: 'Towel Row (3 x 10)' },
        { id: 's4_3', name: 'Step-Up', sets: '3 x 8/leg', note: 'Use a stable step', homeSub: 'Bodyweight Step-Up (3 x 8/leg)' }
      ],
      home: [
        { id: 'sh4_1', name: 'Incline Pushup', sets: '3 x 10', note: 'Choose a stable surface' },
        { id: 'sh4_2', name: 'Towel Row', sets: '3 x 10', note: 'Use a secure anchor' },
        { id: 'sh4_3', name: 'Bodyweight Step-Up', sets: '3 x 8/leg', note: 'Use a stable step' }
      ]
    }
  ],
  athletic: [
    {
      day: 'Day 1', title: 'Core Stability & Mobility',
      focus: 'Posture reset, unilateral balance, and Zone 2 base.',
      gym: [
        { id: 'a1_1', name: 'Cable Pallof Press', sets: '4 x 12/side', note: 'Anti-rotation core', homeSub: 'Side Plank Reach-Through (4 x 30s)' },
        { id: 'a1_2', name: 'Face Pulls', sets: '4 x 15', note: 'Rear delts & posture', homeSub: 'Prone Y-T-W Raises (4 x 15)' }
      ],
      home: [
        { id: 'ah1_1', name: 'Side Plank Reach-Through', sets: '4 x 30s/side', note: 'Core stability' },
        { id: 'ah1_2', name: 'Prone Y-T-W Raises', sets: '4 x 15', note: 'Posture fix' }
      ]
    },
    {
      day: 'Day 2', title: 'Mobility & Balance',
      focus: 'Practice stable single-leg movement and comfortable hip mobility.',
      gym: [
        { id: 'a2_1', name: 'Bulgarian Split Squat', sets: '3 x 8/leg', note: 'Use support if needed', homeSub: 'Bodyweight Split Squat (3 x 10/leg)' },
        { id: 'a2_2', name: 'Cossack Squat', sets: '3 x 6/side', note: 'Keep range comfortable', homeSub: 'Side Lunge (3 x 8/side)' },
        { id: 'a2_3', name: 'Incline Walk', sets: '15 min', note: 'Easy conversational pace', homeSub: 'Brisk Walk (15 min)' }
      ],
      home: [
        { id: 'ah2_1', name: 'Bodyweight Split Squat', sets: '3 x 10/leg', note: 'Use support if needed' },
        { id: 'ah2_2', name: 'Side Lunge', sets: '3 x 8/side', note: 'Move within a comfortable range' },
        { id: 'ah2_3', name: 'Brisk Walk', sets: '15 min', note: 'Easy conversational pace' }
      ]
    },
    {
      day: 'Day 3', title: 'Zone 2 & Mobility',
      focus: 'A steady aerobic session and gentle upper-back mobility.',
      gym: [
        { id: 'a3_1', name: 'Rowing Machine or Bike', sets: '20 min', note: 'Choose a comfortable pace', homeSub: 'Outdoor Brisk Walk (20 min)' },
        { id: 'a3_2', name: 'Thoracic Rotations', sets: '3 x 8/side', note: 'Move gently', homeSub: 'Open-Book Rotation (3 x 8/side)' }
      ],
      home: [
        { id: 'ah3_1', name: 'Outdoor Brisk Walk', sets: '20 min', note: 'Choose a comfortable pace' },
        { id: 'ah3_2', name: 'Open-Book Rotation', sets: '3 x 8/side', note: 'Move gently' }
      ]
    },
    {
      day: 'Day 4', title: 'Athletic Conditioning',
      focus: 'Short, adaptable full-body conditioning.',
      gym: [
        { id: 'a4_1', name: 'Medicine Ball Slam', sets: '3 x 10', note: 'Use a light ball and controlled form', homeSub: 'Squat-to-Reach (3 x 10)' },
        { id: 'a4_2', name: 'Kettlebell Goblet Squat', sets: '3 x 10', note: 'Move within a comfortable range', homeSub: 'Bodyweight Squat (3 x 12)' }
      ],
      home: [
        { id: 'ah4_1', name: 'Squat-to-Reach', sets: '3 x 10', note: 'Use a comfortable range' },
        { id: 'ah4_2', name: 'Shadowboxing Intervals', sets: '4 x 45s', note: 'Rest as needed between rounds' }
      ]
    }
  ],
  isometric: [
    {
      day: 'Day 1', title: 'Isometric Holds & Core Stability',
      focus: 'Static holds with steady breathing and comfortable, controlled positions.',
      gym: [
        { id: 'i1_1', name: 'Wall Sit (Thighs Parallel)', sets: '4 x 60-90s', note: 'Breathe steadily — never hold breath', homeSub: 'Wall Sit (4 x 60-90s)' },
        { id: 'i1_2', name: 'RKC Forearm Plank', sets: '4 x 45-60s', note: 'Pull elbows toward toes', homeSub: 'RKC Forearm Plank (4 x 45-60s)' },
        { id: 'i1_3', name: 'Dead Hang (Pull-Up Bar)', sets: '3 x 45s', note: 'Grip & spine decompression', homeSub: 'Towel Grip Hang (3 x 35s)' }
      ],
      home: [
        { id: 'ih1_1', name: 'Wall Sit (Thighs Parallel)', sets: '4 x 60-90s', note: 'Breathe steadily' },
        { id: 'ih1_2', name: 'RKC Forearm Plank', sets: '4 x 45-60s', note: 'Deep core tension' },
        { id: 'ih1_3', name: 'Hollow Body Hold', sets: '3 x 35s', note: 'Press lower back to floor' }
      ]
    },
    {
      day: 'Day 2', title: 'Core & Anti-Rotation',
      focus: 'Controlled static holds with steady breathing.',
      gym: [
        { id: 'i2_1', name: 'Forearm Plank', sets: '3 x 30-45s', note: 'Stop if you cannot maintain a comfortable position', homeSub: 'Forearm Plank (3 x 30-45s)' },
        { id: 'i2_2', name: 'Side Plank', sets: '3 x 20-30s/side', note: 'Modify with knees down', homeSub: 'Side Plank from Knees (3 x 20s/side)' }
      ],
      home: [
        { id: 'ih2_1', name: 'Forearm Plank', sets: '3 x 30-45s', note: 'Breathe steadily' },
        { id: 'ih2_2', name: 'Side Plank from Knees', sets: '3 x 20s/side', note: 'Choose a comfortable hold' }
      ]
    },
    {
      day: 'Day 3', title: 'Upper Body Holds',
      focus: 'Short, controlled upper-body isometric variations.',
      gym: [
        { id: 'i3_1', name: 'Dead Hang', sets: '3 x 20-40s', note: 'Use assistance as needed', homeSub: 'Towel Grip Hold (3 x 20s)' },
        { id: 'i3_2', name: 'Incline Pushup Hold', sets: '3 x 20s', note: 'Choose a comfortable height', homeSub: 'Wall Pushup Hold (3 x 20s)' }
      ],
      home: [
        { id: 'ih3_1', name: 'Towel Grip Hold', sets: '3 x 20s', note: 'Keep the hold comfortable' },
        { id: 'ih3_2', name: 'Wall Pushup Hold', sets: '3 x 20s', note: 'Keep breathing steadily' }
      ]
    },
    {
      day: 'Day 4', title: 'Full-Body Stability',
      focus: 'A short, low-impact circuit of comfortable static positions.',
      gym: [
        { id: 'i4_1', name: 'Wall Sit', sets: '3 x 30-45s', note: 'Choose a comfortable knee angle', homeSub: 'Wall Sit (3 x 30-45s)' },
        { id: 'i4_2', name: 'Forearm Plank', sets: '3 x 30s', note: 'Modify as needed', homeSub: 'Forearm Plank (3 x 30s)' },
        { id: 'i4_3', name: 'Glute Bridge Hold', sets: '3 x 30s', note: 'Keep the position comfortable', homeSub: 'Glute Bridge Hold (3 x 30s)' }
      ],
      home: [
        { id: 'ih4_1', name: 'Wall Sit', sets: '3 x 30-45s', note: 'Choose a comfortable knee angle' },
        { id: 'ih4_2', name: 'Forearm Plank', sets: '3 x 30s', note: 'Modify as needed' },
        { id: 'ih4_3', name: 'Glute Bridge Hold', sets: '3 x 30s', note: 'Keep the position comfortable' }
      ]
    }
  ]
};

export const SCIENCE_CARDS = {
  endomorph: [
    { title: 'Protein Retention Target', body: 'Meta-analyses confirm ~1.6 g/kg/day of protein maximizes muscle retention during resistance training and keeps hunger flat.', url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/', label: 'Morton et al., PubMed' },
    { title: 'NEAT & Daily Steps', body: 'Non-Exercise Activity Thermogenesis (walking, standing, daily movement) drives fat loss without triggering high-intensity hunger spikes.', url: 'https://pubmed.ncbi.nlm.nih.gov/12468415/', label: 'Levine NEAT, PubMed' },
    { title: 'Isometrics & Stability', body: 'Static holds are one way to practice strength and control. Choose a comfortable variation; this app does not assess or treat blood pressure.', url: 'https://pubmed.ncbi.nlm.nih.gov/37491419/', label: 'Edwards et al., BJSM' }
  ],
  mesomorph: [
    { title: 'Optimal Hypertrophy Protein', body: 'Resistance-training meta-regression places the muscle-gain protein sweet spot at 1.6–1.8 g/kg/day.', url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/', label: 'Morton et al., PubMed' },
    { title: 'Coaching Beyond Labels', body: 'NASM guidelines emphasize progressive overload and recovery over rigid somatotype stereotypes.', url: 'https://www.nasm.org/resource-center/blog/fitness/body-types-explained-mesomorph-ectomorph-and-endomorph', label: 'NASM Body Types' },
    { title: 'Isometrics & Stability', body: 'Static holds can be adapted to different ability levels. Use a comfortable position and stop if you feel pain or dizziness.', url: 'https://pubmed.ncbi.nlm.nih.gov/37491419/', label: 'Edwards et al., BJSM' }
  ],
  ectomorph: [
    { title: 'Lean Mass Surplus', body: 'Pair 1.6–1.7 g/kg/day protein with consistent complex carbs and liquid calories to maintain a steady surplus.', url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/', label: 'Morton et al., PubMed' },
    { title: 'Managing High NEAT', body: 'Spontaneous daily movement can burn off a hardgainer surplus—track weekly weight and keep cardio moderate.', url: 'https://pubmed.ncbi.nlm.nih.gov/12468415/', label: 'Levine NEAT, PubMed' },
    { title: 'Isometrics & Core Bracing', body: 'Planks and hollow holds are optional ways to practice trunk control. Choose a variation that feels comfortable.', url: 'https://pubmed.ncbi.nlm.nih.gov/37491419/', label: 'Edwards et al., BJSM' }
  ]
};
