<template>
  <div class="app-container">
    <h1 style="width: auto; margin: 0 auto; text-align: center">
      大文件上传插件化组件 Demo
    </h1>
    <Upload
      ref="uploaderRef"
      :upload-url="uploadUrl"
      :check-url="checkUrl"
      :upload-action-url="uploadActionUrl"
      :merge-url="mergeUrl"
      :cancel-url="cancelUrl"
      :sse-url="sseUrl"
      :headers="headers"
      :chunk-size="chunkSize"
      :max-concurrency="maxConcurrency"
      :show-ui="true"
    >
      <template #trigger="{ open }">
        <button type="button" class="btn" @click="open">自定义选择文件</button>
      </template>
    </Upload>
  </div>
</template>

<script setup lang="ts">
import Upload from "./components/Upload.vue";
const uploadUrl = "http://192.168.31.235:1148/file";
const checkUrl = "/check";
const uploadActionUrl = "/upload";
const mergeUrl = "/merge";
const cancelUrl = "/cancel";
const sseUrl = "http://192.168.31.235:1148/file/uploadEvents";
const headers = {
  Authorization: "Bearer my-secret-token",
};
const chunkSize = 5 * 1024 * 1024;
const maxConcurrency = 4;
</script>

<style>
.app-container {
  font-family: Avenir, Helvetica, Arial, sans-serif;
  text-align: left;
  color: #2c3e50;
  margin-top: 60px;
}
.btn {
  border-radius: 6px;
  border: 1px solid #d0d0d0;
  padding: 6px 14px;
  background: #ffffff;
  cursor: pointer;
}
</style>
