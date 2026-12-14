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
    }
  ],
  isometric: [
    {
      day: 'Day 1', title: 'Isometric Holds & BP Protocol',
      focus: 'Zero-impact static holds shown in BJSM meta-analyses to lower resting blood pressure.',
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
    }
  ]
};

export const SCIENCE_CARDS = {
  endomorph: [
    { title: 'Protein Retention Target', body: 'Meta-analyses confirm ~1.6 g/kg/day of protein maximizes muscle retention during resistance training and keeps hunger flat.', url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/', label: 'Morton et al., PubMed' },
    { title: 'NEAT & Daily Steps', body: 'Non-Exercise Activity Thermogenesis (walking, standing, daily movement) drives fat loss without triggering high-intensity hunger spikes.', url: 'https://pubmed.ncbi.nlm.nih.gov/12468415/', label: 'Levine NEAT, PubMed' },
    { title: 'Isometrics & Resting BP', body: 'A 270-trial BJSM meta-analysis ranked isometric holds (wall sits & planks) highest for lowering resting blood pressure.', url: 'https://pubmed.ncbi.nlm.nih.gov/37491419/', label: 'Edwards et al., BJSM' }
  ],
  mesomorph: [
    { title: 'Optimal Hypertrophy Protein', body: 'Resistance-training meta-regression places the muscle-gain protein sweet spot at 1.6–1.8 g/kg/day.', url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/', label: 'Morton et al., PubMed' },
    { title: 'Coaching Beyond Labels', body: 'NASM guidelines emphasize progressive overload and recovery over rigid somatotype stereotypes.', url: 'https://www.nasm.org/resource-center/blog/fitness/body-types-explained-mesomorph-ectomorph-and-endomorph', label: 'NASM Body Types' },
    { title: 'Isometrics & Tendon Health', body: 'Static holds strengthen connective tissue and improve cardiovascular markers with zero joint impact.', url: 'https://pubmed.ncbi.nlm.nih.gov/37491419/', label: 'Edwards et al., BJSM' }
  ],
  ectomorph: [
    { title: 'Lean Mass Surplus', body: 'Pair 1.6–1.7 g/kg/day protein with consistent complex carbs and liquid calories to maintain a steady surplus.', url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/', label: 'Morton et al., PubMed' },
    { title: 'Managing High NEAT', body: 'Spontaneous daily movement can burn off a hardgainer surplus—track weekly weight and keep cardio moderate.', url: 'https://pubmed.ncbi.nlm.nih.gov/12468415/', label: 'Levine NEAT, PubMed' },
    { title: 'Isometrics & Core Bracing', body: 'Planks and hollow holds improve barbell bracing so you lift heavier safely.', url: 'https://pubmed.ncbi.nlm.nih.gov/37491419/', label: 'Edwards et al., BJSM' }
  ]
};
