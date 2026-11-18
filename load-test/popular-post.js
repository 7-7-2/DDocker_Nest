/* eslint-disable no-undef */
// Simulates concentrated traffic on a popular post
// behaviour workload

import http from 'k6/http';
import { check } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 10 },
    { duration: '30s', target: 30 },
    { duration: '30s', target: 50 },
    { duration: '30s', target: 100 },
    { duration: '30s', target: 120 },
    { duration: '30s', target: 150 },
    { duration: '30s', target: 200 },
    { duration: '30s', target: 250 },
    { duration: '30s', target: 300 },
    { duration: '30s', target: 350 },
    { duration: '30s', target: 400 },
  ],

  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<300', 'p(99)<500'],
  },
};

export default function () {
  const postId = __ENV.TEST_POST_ID || 'ekwHMZp5vtnxiFYu9cSH6';
  const url = __ENV.LOAD_TEST_URL || 'http://127.0.0.1:4000/api';

  const response = http.get(`${url}/posts/${postId}`);

  check(response, {
    'status is 200': (res) => res.status === 200,
  });
}
