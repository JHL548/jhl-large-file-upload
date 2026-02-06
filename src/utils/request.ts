import axios from 'axios';

const service = axios.create({
  baseURL: 'http://192.168.31.235:8080',
  // baseURL: 'http://localhost:8080',
  timeout: 0, // No timeout for uploads
});

service.interceptors.request.use(
  (config) => {
    config.headers.Authorization = 'Bearer my-secret-token';
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

service.interceptors.response.use(
  (response) => {
    return response.data;
  },
  (error) => {
    return Promise.reject(error);
  }
);

export default service;
