// Simulates concentrated caffeine intake activity during peak hours.
// behaviour workload
// check user row contention(user.sum) / POST intake workload

import http from 'k6/http';
import { check, sleep } from 'k6';
import { uuidv4 } from 'https://jslib.k6.io/k6-utils/1.4.0/index.js';

const BRANDS = [
  'bbak',
  'ediya',
  'hollys',
  'compose',
  'mammoth',
  'private',
  'pascucci',
  'theventi',
  'tomntoms',
  'angelinus',
  'starbucks',
  'banapresso',
  'coffeebean',
  'megacoffee',
  'paulbassett',
];

//size, shot, intensity
const productsMap = {
  angelinus: {
    menu: '아메리카노',
    brand: 'angelinus',
    caffeine: 317,
    size: 'Regular',
  },
  bbak: {
    menu: '앗!메리카노',
    brand: 'bbak',
    caffeine: 237,
    size: 'Regular',
  },
  banapresso: {
    menu: '시그니처 아메리카노',
    brand: 'banapresso',
    caffeine: 218,
    size: 'Regular',
  },
  compose: {
    menu: '아메리카노',
    brand: 'compose',
    caffeine: 156,
    size: 'Regular',
  },
  coffeebean: {
    menu: '아이스 아메리카노',
    brand: 'coffeebean',
    caffeine: 99,
    size: 'Regular',
  },
  ediya: {
    menu: '카페 아메리카노',
    brand: 'ediya',
    caffeine: 91,
    size: 'Regular',
  },
  hollys: {
    menu: '아메리카노',
    brand: 'hollys',
    caffeine: 114,
    size: 'Regular',
  },
  mammoth: {
    menu: '아메리카노',
    brand: 'mammoth',
    caffeine: 243,
    size: 'Regular',
  },
  megacoffee: {
    menu: '아메리카노',
    brand: 'megacoffee',
    caffeine: 204,
    size: 'Regular',
  },
  pascucci: {
    menu: '아메리카노',
    brand: 'pascucci',
    caffeine: 227,
    size: 'Regular',
  },
  paulbassett: {
    menu: '아메리카노',
    brand: 'paulbassett',
    caffeine: 160,
    size: 'Regular',
  },
  private: {
    menu: '나만의 카페',
    brand: 'private',
    caffeine: 120,
    size: 'Regular',
  },
  starbucks: {
    menu: '아이스 카페 아메리카노',
    brand: 'starbucks',
    caffeine: 150,
    size: 'Regular',
  },
  theventi: {
    menu: '아메리카노',
    brand: 'theventi',
    caffeine: 215,
    size: 'Regular',
  },
  tomntoms: {
    menu: '아메리카노',
    brand: 'theventi',
    caffeine: 215,
    size: 'Regular',
  },
};

export const options = {
  stages: [
    { duration: '10s', target: 10 },
    { duration: '10s', target: 20 },
    { duration: '10s', target: 30 },
    { duration: '10s', target: 40 },
    { duration: '10s', target: 50 },
    { duration: '10s', target: 60 },
    { duration: '10s', target: 70 },
    { duration: '10s', target: 80 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<300', 'p(99)<500'],
  },
};

export default function () {
  const baseUrl = __ENV.LOAD_TEST_URL || 'http://localhost:4000/api';
  const brandName = BRANDS[Math.floor(Math.random() * BRANDS.length)];

  const product = productsMap[brandName];

  const body = JSON.stringify({
    brandId: brandName,
    caffeine: product.caffeine,
    size: product.size,
    productName: product.menu,
  });
  //LoadTestAuthGuard required(injecting userId via nanoid, passing JWT)
  //
  const idempotencyKey = uuidv4();

  const response = http.post(`${baseUrl}/caffeine/intake`, body, {
    headers: {
      'Idempotency-Key': idempotencyKey,
      'Content-Type': 'application/json',
    },
  });
}
