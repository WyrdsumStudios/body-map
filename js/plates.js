/**
 * Front and back plates are recolored from public-domain Gray's Anatomy
 * collages by Mikael Häggström. Hit paths sit on those plates.
 * The side view stays in figures.js: a matching full-body lateral plate
 * is not in that set.
 */

const FRONT_W = 780;
const BACK_W = 655;

function ring(points) {
  return `${points.map(([x, y], index) => `${index ? "L" : "M"}${x} ${y}`).join(" ")} Z`;
}

function mirrorX(points, width) {
  return points.map(([x, y]) => [width - x, y]);
}

function pair(width, rightShapes) {
  const muscles = [];
  for (const [key, points] of Object.entries(rightShapes)) {
    muscles.push({ id: `r-${key}`, key, d: ring(points) });
    muscles.push({ id: `l-${key}`, key, d: ring(mirrorX(points, width)) });
  }
  return muscles;
}

function one(side, key, points) {
  return { id: `${side}-${key}`, key, d: ring(points) };
}

// Body's right is the left half of the front plate (the figure faces us).
const FRONT_RIGHT = {
  "upper-trapezius": [[358, 168], [310, 186], [248, 228], [278, 258], [340, 228], [378, 196]],
  sternocleidomastoid: [[346, 164], [372, 174], [362, 232], [342, 236], [334, 188]],
  deltoid: [[236, 244], [176, 278], [154, 348], [198, 368], [236, 312], [262, 258]],
  "pectoralis-major": [[268, 262], [372, 250], [388, 338], [342, 392], [276, 362], [248, 300]],
  "serratus-anterior": [[246, 338], [292, 358], [286, 458], [244, 468], [228, 384]],
  "rectus-abdominis": [[322, 382], [386, 376], [380, 568], [344, 598], [316, 548], [318, 428]],
  "external-oblique": [[240, 368], [318, 398], [328, 568], [268, 628], [232, 528], [236, 420]],
  iliopsoas: [[298, 588], [368, 604], [376, 698], [328, 718], [292, 652]],
  "tensor-fasciae-latae": [[242, 598], [296, 616], [302, 708], [252, 716], [232, 652]],
  sartorius: [[278, 618], [312, 642], [348, 900], [372, 1048], [346, 1058], [318, 910], [268, 662]],
  "rectus-femoris": [[298, 700], [356, 734], [368, 1010], [318, 1052], [292, 900]],
  "vastus-lateralis": [[248, 688], [312, 724], [308, 1030], [252, 1010], [242, 780]],
  "vastus-medialis": [[338, 900], [386, 968], [376, 1072], [324, 1048], [328, 952]],
  "adductor-longus": [[342, 678], [388, 712], [382, 908], [342, 888]],
  gracilis: [[372, 698], [398, 732], [390, 1048], [364, 1058], [368, 760]],
  "tibialis-anterior": [[298, 1104], [348, 1128], [336, 1310], [298, 1296], [292, 1164]],
  "fibularis-longus": [[262, 1112], [308, 1136], [296, 1316], [256, 1288], [254, 1168]],
  "biceps-brachii": [[168, 328], [214, 352], [198, 488], [156, 508], [146, 404]],
  brachialis: [[146, 432], [178, 454], [170, 536], [140, 514]],
  brachioradialis: [[128, 492], [168, 516], [146, 668], [108, 646], [112, 544]],
  "forearm-flexors": [[156, 504], [204, 534], [176, 708], [132, 688], [138, 564]],
};

// Back plate: viewer's left is the body's left. The right shoulder of the
// plate is the dissected side (rhomboids, infraspinatus).
const BACK_LEFT = {
  "upper-trapezius": [[300, 40], [250, 70], [190, 120], [210, 160], [280, 130], [320, 80]],
  "middle-trapezius": [[250, 140], [310, 150], [320, 210], [250, 230], [210, 180]],
  "lower-trapezius": [[280, 200], [320, 220], [310, 340], [260, 360], [240, 260]],
  suboccipitals: [[300, 28], [340, 30], [336, 58], [304, 60]],
  "levator-scapulae": [[250, 70], [290, 80], [270, 140], [230, 130]],
  "latissimus-dorsi": [[230, 200], [290, 230], [300, 430], [240, 470], [210, 320]],
  "erector-spinae": [[290, 160], [322, 170], [318, 460], [286, 470], [278, 240]],
  "quadratus-lumborum": [[240, 380], [286, 390], [290, 470], [236, 460]],
  "gluteus-medius": [[248, 348], [312, 352], [308, 408], [244, 414]],
  "gluteus-maximus": [[218, 378], [322, 384], [318, 468], [222, 474]],
  "biceps-femoris": [[246, 470], [304, 488], [296, 760], [250, 748]],
  semitendinosus: [[286, 590], [322, 610], [310, 780], [278, 760]],
  semimembranosus: [[270, 700], [310, 720], [300, 820], [262, 800]],
  gastrocnemius: [[254, 760], [310, 780], [304, 880], [258, 870]],
  soleus: [[260, 840], [308, 850], [300, 920], [262, 910]],
  deltoid: [[176, 130], [140, 170], [120, 230], [160, 250], [190, 190]],
  "triceps-brachii": [[120, 200], [160, 220], [140, 340], [90, 360], [80, 260]],
  brachioradialis: [[70, 320], [110, 340], [80, 430], [40, 410]],
  "forearm-extensors": [[90, 340], [140, 360], [110, 460], [55, 440]],
};

const BACK_RIGHT_EXTRA = {
  "rhomboid-minor": [[360, 150], [430, 145], [440, 185], [370, 195]],
  "rhomboid-major": [[350, 185], [460, 175], [470, 250], [360, 270]],
  infraspinatus: [[380, 160], [490, 155], [500, 240], [400, 250]],
  "teres-major": [[360, 240], [450, 250], [430, 310], [350, 290]],
};

export const PLATES = {
  front: {
    viewBox: `0 0 ${FRONT_W} 1471`,
    width: FRONT_W,
    muscle: "assets/plates/front-muscle.png",
    base: "assets/plates/front-base.png",
    labels: [
      { x: 210, y: 1448, text: "R" },
      { x: 570, y: 1448, text: "L" },
    ],
    muscles: pair(FRONT_W, FRONT_RIGHT),
  },
  back: {
    viewBox: `0 0 ${BACK_W} 938`,
    width: BACK_W,
    muscle: "assets/plates/back-muscle.png",
    base: "assets/plates/back-base.png",
    labels: [
      { x: 160, y: 920, text: "L" },
      { x: 490, y: 920, text: "R" },
    ],
    muscles: [
      ...Object.entries(BACK_LEFT).map(([key, points]) => one("l", key, points)),
      ...Object.entries(BACK_LEFT).map(([key, points]) => one("r", key, mirrorX(points, BACK_W))),
      ...Object.entries(BACK_RIGHT_EXTRA).map(([key, points]) => one("r", key, points)),
      ...Object.entries(BACK_RIGHT_EXTRA).map(([key, points]) => one("l", key, mirrorX(points, BACK_W))),
    ],
  },
};
