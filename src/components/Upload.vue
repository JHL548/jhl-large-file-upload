<template>
  <div class="upload-root">
    <div v-if="showUI" class="upload-panel">
      <div class="upload-trigger">
        <slot name="trigger" :open="openFileDialog" :upload="handleFilesUpload">
          <button type="button" class="btn" @click="openFileDialog">
            选择文件
          </button>
        </slot>
        <input
          ref="fileInputRef"
          class="file-input"
          type="file"
          multiple
          @change="handleInputChange"
        />
      </div>

      <div v-if="fileList.length" class="file-list">
        <div v-for="item in fileList" :key="item.id" class="file-item">
          <div class="file-header">
            <div class="file-name">{{ item.file.name }}</div>
            <div class="file-status">{{ item.status }}</div>
          </div>

          <div class="progress-row">
            <div class="label">Hash</div>
            <div class="progress">
              <div
                class="progress-bar"
                :style="{ width: item.hashPercentage + '%' }"
              ></div>
            </div>
            <div class="value">{{ item.hashPercentage }}%</div>
          </div>

          <div class="progress-row">
            <div class="label">Total</div>
            <div class="progress">
              <div
                class="progress-bar success"
                :style="{ width: item.totalPercentage + '%' }"
              ></div>
            </div>
            <div class="value">{{ item.totalPercentage }}%</div>
          </div>

          <div class="file-actions">
            <button
              type="button"
              class="btn"
              @click="handlePause(item.id)"
              :disabled="item.status !== 'uploading'"
            >
              暂停
            </button>
            <button
              type="button"
              class="btn"
              @click="handleResume(item.id)"
              :disabled="item.status !== 'paused'"
            >
              继续
            </button>
            <button
              type="button"
              class="btn danger"
              @click="handleCancel(item.id)"
              :disabled="item.status === 'success' || item.status === 'error' || item.status === 'hashing'"
            >
              取消
            </button>
            <button
              v-if="item.status === 'success' || item.status === 'error'"
              type="button"
              class="btn"
              @click="handleRemove(item.id)"
            >
              删除记录
            </button>
          </div>

          <div v-if="item.chunks.length" class="chunk-grid">
            <div
              v-for="chunk in item.chunks"
              :key="chunk.chunkHash"
              class="chunk-cell"
              :class="chunk.status"
              :title="chunk.chunkHash"
            ></div>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="upload-hidden">
      <slot
        name="trigger"
        :open="openFileDialog"
        :upload="handleFilesUpload"
      ></slot>
      <input
        ref="fileInputRef"
        class="file-input"
        type="file"
        multiple
        @change="handleInputChange"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * ==========================================
 * 数据定义区域 (Data Definitions)
 * ==========================================
 */
import { ref, computed, onUnmounted, type Ref } from "vue";
import axios from "axios";
import HashWorker from "../worker/hash.worker?worker&inline";

// 上传文件整体状态枚举，包含 'cancelled' 状态
export type FileUploadStatus =
  | "wait"
  | "hashing"
  | "uploading"
  | "paused"
  | "success"
  | "error"
  | "cancelled";

// 单切片的上传状态枚举
export type ChunkUploadStatus = "wait" | "uploading" | "success" | "error";

// 单个切片的数据结构接口
export interface ChunkData {
  fileHash: string; // 文件整体Hash
  index: number; // 切片索引
  chunkHash: string; // 切片Hash（目前直接使用索引转字符串）
  chunk: Blob; // 切片二进制数据
  size: number; // 切片大小
  percentage: number; // 切片上传进度
  status: ChunkUploadStatus; // 切片状态
}

// 单文件上传的完整状态结构接口
export interface FileUploadItem {
  id: string; // 唯一标识
  file: File; // 原始文件对象
  hash: string; // 文件Hash值
  fileId?: string; // 合并完成后由后端返回的文件唯一标识
  url?: string; // 合并完成后由后端返回的文件访问地址
  status: FileUploadStatus; // 当前状态
  hashPercentage: number; // Hash计算进度
  totalPercentage: number; // 总上传进度
  chunks: ChunkData[]; // 切片列表
  controllers: AbortController[]; // 用于取消请求的控制器列表
  eventSource: EventSource | null; // SSE连接对象
}

// 切片基础结构接口
interface FileChunk {
  file: Blob;
}

// 组件Props接口定义
export interface UploadProps {
  headers?: Record<string, string>; // 请求头
  sseUrl?: string; // SSE连接地址
  uploadUrl: string; // 上传接口基准地址
  checkUrl?: string; // 校验接口地址（默认 /check）
  uploadActionUrl?: string; // 上传分片接口地址（默认 /upload）
  mergeUrl?: string; // 合并接口地址（默认 /merge）
  cancelUrl?: string; // 取消接口地址（默认 /cancel）
  chunkSize?: number; // 切片大小（字节）
  maxConcurrency?: number; // 最大并发数
  chunkRequestTimeout?: number; // 单个切片请求超时时间（毫秒）
  chunkRetryCount?: number; // 单个切片最大重试次数
  showUI?: boolean; // 是否显示默认UI
  // 生命周期钩子
  onStart?: (item: FileUploadItem) => void;
  onHashProgress?: (item: FileUploadItem, percentage: number) => void;
  onVerified?: (
    item: FileUploadItem,
    shouldUpload: boolean,
    uploadedChunks: string[],
  ) => void;
  onChunkProgress?: (
    item: FileUploadItem,
    chunkIndex: number,
    percentage: number,
  ) => void;
  onChunkSuccess?: (item: FileUploadItem, chunkIndex: number) => void;
  onChunkError?: (
    item: FileUploadItem,
    chunkIndex: number,
    error: unknown,
  ) => void;
  onPaused?: (item: FileUploadItem) => void;
  onResumed?: (item: FileUploadItem) => void;
  onMerge?: (item: FileUploadItem) => void;
  onCancel?: (item: FileUploadItem) => void;
  onComplete?: (item: FileUploadItem) => void;
  onError?: (item: FileUploadItem, error: unknown) => void;
}

// Props 默认值配置
const props = withDefaults(defineProps<UploadProps>(), {
  headers: () => ({}),
  checkUrl: "/check",
  uploadActionUrl: "/upload",
  mergeUrl: "/merge",
  cancelUrl: "/cancel",
  chunkSize: 5 * 1024 * 1024, // 默认 5MB
  maxConcurrency: 4, // 默认 4并发
  chunkRequestTimeout: 5 * 1000, // 单个切片默认超时 5s
  chunkRetryCount: 3, // 默认重试 3 次
  showUI: true,
  // 钩子默认 undefined
  onStart: undefined,
  onHashProgress: undefined,
  onVerified: undefined,
  onChunkProgress: undefined,
  onChunkSuccess: undefined,
  onChunkError: undefined,
  onPaused: undefined,
  onResumed: undefined,
  onMerge: undefined,
  onCancel: undefined,
  onComplete: undefined,
  onError: undefined,
});

// 定义组件抛出的事件
const emit = defineEmits<{
  (e: "start", item: FileUploadItem): void;
  (e: "hash-progress", item: FileUploadItem, percentage: number): void;
  (
    e: "verified",
    item: FileUploadItem,
    shouldUpload: boolean,
    uploadedChunks: string[],
  ): void;
  (
    e: "chunk-progress",
    item: FileUploadItem,
    chunkIndex: number,
    percentage: number,
  ): void;
  (e: "chunk-success", item: FileUploadItem, chunkIndex: number): void;
  (
    e: "chunk-error",
    item: FileUploadItem,
    chunkIndex: number,
    error: unknown,
  ): void;
  (e: "paused", item: FileUploadItem): void;
  (e: "resumed", item: FileUploadItem): void;
  (e: "merge", item: FileUploadItem): void;
  (e: "cancel", item: FileUploadItem): void;
  (e: "complete", item: FileUploadItem): void;
  (e: "error", item: FileUploadItem, error: unknown): void;
}>();

// 文件选择 input DOM 引用
const fileInputRef = ref<HTMLInputElement | null>(null);
// 核心状态：文件列表与其上传状态集合
const fileList = ref<FileUploadItem[]>([]);
// 是否显示UI的计算属性
const showUI = computed(() => props.showUI);

// 对外暴露的 API 接口定义
export interface UploadExpose {
  uploadFiles: (files: File[] | FileList | Event) => Promise<void>;
  pauseUpload: (fileId: string) => void;
  resumeUpload: (fileId: string) => Promise<void>;
  cancelUpload: (fileId: string) => Promise<void>;
  fileList: Ref<FileUploadItem[]>;
  getFileState: (fileId: string) => FileUploadItem | undefined;
  getChunkState: (fileId: string, chunkIndex: number) => ChunkData | undefined;
}

/**
 * ==========================================
 * 方法定义区域 (Methods)
 * ==========================================
 */

/**
 * 创建 Axios 客户端实例
 * 统一配置 baseURL、headers 和超时时间
 * @returns {AxiosInstance} axios 实例
 */
const createClient = () => {
  return axios.create({
    baseURL: props.uploadUrl,
    headers: props.headers,
    timeout: 0, // 上传不设超时
  });
};

/**
 * 生成唯一的文件 ID
 * 优先使用 crypto.randomUUID，降级使用时间戳+随机数
 * @returns {string} 唯一ID
 */
const createFileId = () => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

/**
 * 创建文件切片
 * @param file 原始文件
 * @param size 切片大小
 * @returns {FileChunk[]} 切片列表
 */
const createFileChunk = (file: File, size: number) => {
  const fileChunkList: FileChunk[] = [];
  let cur = 0;
  while (cur < file.size) {
    fileChunkList.push({ file: file.slice(cur, cur + size) });
    cur += size;
  }
  return fileChunkList;
};

/**
 * 计算文件 Hash
 * 使用 Web Worker 避免阻塞主线程
 * @param fileChunkList 切片列表
 * @param onProgress 进度回调
 * @returns {Promise<string>} 文件Hash
 */
const calculateHash = (
  fileChunkList: FileChunk[],
  onProgress: (percentage: number) => void,
) => {
  return new Promise<string>((resolve, reject) => {
    const worker = new HashWorker();
    worker.postMessage({ fileChunkList });
    worker.onmessage = (e) => {
      const { percentage, hash } = e.data;
      if (typeof percentage === "number") {
        onProgress(Math.floor(percentage));
      }
      if (hash) {
        worker.terminate();
        resolve(hash);
      }
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(err);
    };
  });
};

/**
 * 更新单文件的总进度
 * 基于所有切片的上传进度加权计算
 * 如启用 SSE，则预留部分进度给合并阶段
 * @param item 文件对象
 */
const updateTotalPercentage = (item: FileUploadItem) => {
  if (!item.chunks.length) {
    item.totalPercentage = 0;
    return;
  }
  // 若文件已合并成功，则保持 100%，不再被上传阶段的计算覆盖
  if (item.status === "success") {
    item.totalPercentage = 100;
    return;
  }
  const loaded = item.chunks.reduce((acc, chunk) => {
    // 仅统计已完成切片的大小，避免“刚开始上传就推进进度”
    if (chunk.status === "success") {
      return acc + chunk.size;
    }
    return acc;
  }, 0);
  const ratio = loaded / item.file.size;
  if (props.sseUrl) {
    const uploadWeight = 0.9;
    item.totalPercentage = Math.floor(ratio * uploadWeight * 100);
  } else {
    item.totalPercentage = Math.floor(ratio * 100);
  }
};

/**
 * 解析后端校验接口返回的数据
 * 兼容 axios 响应对象以及多层 data 嵌套
 * @param raw 原始响应数据
 * @returns {Object} { shouldUpload, uploadedChunks }
 */
const parseVerifyResult = (raw: any) => {
  if (!raw) {
    return { shouldUpload: true, uploadedChunks: [] as string[] };
  }
  // axios.get 返回 { data, status, ... }，先取最外层 data
  const level1 = (raw && raw.data !== undefined ? raw.data : raw) as any;
  if (!level1) {
    return { shouldUpload: true, uploadedChunks: [] as string[] };
  }
  // 直接返回 { shouldUpload, uploadedChunks }
  if (typeof level1.shouldUpload === "boolean") {
    return {
      shouldUpload: level1.shouldUpload,
      uploadedChunks: Array.isArray(level1.uploadedChunks)
        ? level1.uploadedChunks.map((v: any) => String(v))
        : [],
    };
  }
  // 返回 { code, msg, data: { shouldUpload, uploadedChunks } } 或 { data: { shouldUpload, uploadedChunks } }
  const inner = level1.data;
  if (inner && typeof inner.shouldUpload === "boolean") {
    return {
      shouldUpload: inner.shouldUpload,
      uploadedChunks: Array.isArray(inner.uploadedChunks)
        ? inner.uploadedChunks.map((v: any) => String(v))
        : [],
    };
  }
  return { shouldUpload: true, uploadedChunks: [] as string[] };
};

/**
 * 校验文件是否已存在或部分上传
 * @param filename 文件名
 * @param fileHash 文件Hash
 * @returns {Promise<Object>} 校验结果
 */
const verifyUpload = async (filename: string, fileHash: string) => {
  const client = createClient();
  const resp = await client.get(props.checkUrl, {
    params: {
      filename,
      fileHash,
      ext: filename.split(".").pop(),
    },
  });
  return parseVerifyResult(resp);
};

/**
 * 发起文件合并请求
 * 当所有切片上传成功后调用
 * @param item 文件对象
 */
const mergeRequest = async (item: FileUploadItem) => {
  const client = createClient();
  await client.post(props.mergeUrl, {
    fileHash: item.hash,
    ext: item.file.name.split(".").pop() || "",
    chunkSize: props.chunkSize,
  });
  props.onMerge?.(item);
  emit("merge", item);
  // 注意：如果是 SSE 模式，合并成功可能由 SSE 通知，这里仅作为请求发送
  // 但对于非耗时合并，可以直接标记成功
  if (!props.sseUrl) {
    item.status = "success";
    item.totalPercentage = 100;
    props.onComplete?.(item);
    emit("complete", item);
  }
};

/**
 * 并发请求调度器
 * 控制最大并发数，支持暂停和错误重试
 * @param item 文件项
 * @param forms 待上传的切片请求列表
 * @param max 最大并发数
 * @returns {Promise<boolean>} 是否全部成功
 */
const sendRequest = (
  item: FileUploadItem,
  forms: Array<{ formData: FormData; index: number }>,
  max: number,
) => {
  return new Promise<boolean>((resolve) => {
    const total = forms.length;
    if (total === 0) {
      resolve(true);
      return;
    }

    let idx = 0;
    let completed = 0;
    let inFlight = 0; // 当前正在进行的请求数
    let stopped = false;

    // 检查是否所有任务完成
    const maybeFinish = (success: boolean) => {
      if (success) {
        resolve(true);
        return;
      }
      if (stopped && inFlight === 0) {
        resolve(false);
      }
    };

    // 启动单个请求
    const launch = async () => {
      // 检查暂停或取消状态，如果是则停止新任务调度
      if (item.status === "paused" || (item.status as FileUploadStatus) === "cancelled") {
        stopped = true;
        maybeFinish(false);
        return;
      }
      if (idx >= total) {
        return;
      }
      const current = forms[idx];
      if (!current) {
        return;
      }
      idx++;
      const chunk = item.chunks[current.index];
      if (!chunk) {
        completed++;
        if (completed === total) {
          resolve(true);
        }
        return;
      }

      // 更新切片状态
      chunk.status = "uploading";
      const controller = new AbortController();
      item.controllers.push(controller);
      inFlight++;

      let success = false;
      let lastError: unknown = null;

      // 切片上传重试机制：超时或失败时在允许次数内自动重试
      for (let attempt = 0; attempt < props.chunkRetryCount; attempt++) {
        try {
          // 再次检查取消状态，避免在重试间隙被取消但仍发请求
          if ((item.status as FileUploadStatus) === "cancelled") {
            const err = new axios.Cancel("Cancelled");
            throw err;
          }

          const client = createClient();
          await client.post(props.uploadActionUrl, current.formData, {
            signal: controller.signal,
            timeout: props.chunkRequestTimeout,
            onUploadProgress: (progressEvent) => {
              const totalSize = progressEvent.total || 0;
              if (totalSize > 0) {
                chunk.percentage = Math.floor(
                  (progressEvent.loaded / totalSize) * 100,
                );
                updateTotalPercentage(item); // 实时更新总进度
                props.onChunkProgress?.(item, current.index, chunk.percentage);
                emit("chunk-progress", item, current.index, chunk.percentage);
              }
            },
          });
          success = true;
          lastError = null;
          break;
        } catch (e) {
          lastError = e;
          // 被外部取消/暂停则不再重试
          if (axios.isCancel(e)) {
            break;
          }
          // 达到最大重试次数后跳出循环
          if (attempt === props.chunkRetryCount - 1) {
            break;
          }
        }
      }

      if (success) {
        // 请求成功
        chunk.status = "success";
        chunk.percentage = 100;
        updateTotalPercentage(item);
        props.onChunkSuccess?.(item, current.index);
        emit("chunk-success", item, current.index);
      } else if (lastError) {
        if (axios.isCancel(lastError)) {
          // 被暂停/取消
          chunk.status = "wait";
          chunk.percentage = 0;
        } else {
          // 超时或多次重试失败
          chunk.status = "error";
          props.onChunkError?.(item, current.index, lastError);
          emit("chunk-error", item, current.index, lastError);
        }
        updateTotalPercentage(item);
      }

      try {
        // finally 逻辑：清理 controller 并继续调度
      } finally {
        // 清理 controller
        item.controllers = item.controllers.filter((it) => it !== controller);
        inFlight--;
        completed++;
        if (completed === total) {
          resolve(true);
          return;
        }
        // 继续调度下一个，前提是未停止
        if (!stopped) {
          launch();
        } else {
          maybeFinish(false);
        }
      }
    };

    // 初始启动 max 个请求
    while (inFlight < max && idx < total) {
      launch();
    }
  });
};

/**
 * 切片上传流程
 * 过滤已上传切片 -> 并发上传 -> 触发合并
 * @param item 文件对象
 * @param uploadedChunks 已上传的切片Hash列表
 */
const uploadChunks = async (item: FileUploadItem, uploadedChunks: string[]) => {
  // 如果已取消，直接返回
  if ((item.status as FileUploadStatus) === "cancelled") return;

  const requestListToUpload = item.chunks
    .filter((chunk) => !uploadedChunks.includes(chunk.chunkHash))
    .map((chunk) => {
      const formData = new FormData();
      formData.append("chunk", chunk.chunk);
      formData.append("chunkHash", chunk.chunkHash);
      formData.append("fileHash", item.hash);
      formData.append("index", chunk.index.toString());
      return { formData, index: chunk.index };
    });

  const result = await sendRequest(
    item,
    requestListToUpload,
    props.maxConcurrency,
  );
  // 如果全部完成且未暂停/取消，则合并
  if (result && item.status !== "paused" && (item.status as FileUploadStatus) !== "cancelled") {
    await mergeRequest(item);
  }
};

/**
 * 建立 SSE 连接
 * 用于监听后端耗时合并的完成通知
 * @param item 文件对象
 */
const setupSse = (item: FileUploadItem) => {
  if (!props.sseUrl || item.eventSource || !item.hash) return;
  let url = props.sseUrl;
  try {
    const sseUrl = new URL(props.sseUrl, window.location.origin);
    sseUrl.searchParams.set("file_hash", item.hash);
    url = sseUrl.toString();
  } catch {
    if (props.sseUrl.indexOf("?") === -1) {
      url = `${props.sseUrl}?file_hash=${encodeURIComponent(item.hash)}`;
    } else {
      url = `${props.sseUrl}&file_hash=${encodeURIComponent(item.hash)}`;
    }
  }
  const eventSource = new EventSource(url);
  item.eventSource = eventSource;
  const handleSseEvent = (evt: MessageEvent) => {
    try {
      const raw = typeof evt.data === "string" ? evt.data.trim() : evt.data;
      let payload: any = null;
      try {
        payload = JSON.parse(raw);
      } catch {
        return;
      }
      let data = payload?.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data && payload && typeof payload === "object") {
        data = payload;
      }
      console.log("SSE返回", data);
      const eventName = String(data?.event ?? "").toLowerCase();
      if (eventName !== "upload_complete") {
        return;
      }
      if (typeof data.file_hash === "string" && data.file_hash !== item.hash) {
        return;
      }
      const status = String(data.status || "").toLowerCase();
      if (status === "completed" || status === "success") {
        if (typeof data.file_id === "string") {
          item.fileId = data.file_id;
        }
        if (typeof data.url === "string") {
          item.url = data.url;
        }
        item.status = "success";
        item.totalPercentage = 100;
        props.onComplete?.(item);
        emit("complete", item);
      } else if (status === "failed" || status === "error") {
        item.status = "error";
        const err = new Error("merge failed");
        props.onError?.(item, err);
        emit("error", item, err);
      }
      eventSource.close();
      item.eventSource = null;
    } catch {
      return;
    }
  };
  eventSource.onmessage = handleSseEvent;
  eventSource.addEventListener("notify", handleSseEvent as EventListener);
  eventSource.addEventListener(
    "upload_complete",
    handleSseEvent as EventListener,
  );
};

/**
 * 单文件上传核心流程
 * 1. 计算 Hash
 * 2. 校验文件状态（秒传/断点续传）
 * 3. 切片并上传
 * 4. 合并
 * @param item 文件对象
 */
const uploadSingleFile = async (item: FileUploadItem) => {
  try {
    props.onStart?.(item);
    emit("start", item);
    item.status = "hashing";
    item.hashPercentage = 0;

    // 切片
    const fileChunkList = createFileChunk(item.file, props.chunkSize);

    // 计算 Hash
    const hash = await calculateHash(fileChunkList, (percentage) => {
      // 检查是否已取消
      if ((item.status as FileUploadStatus) === "cancelled") return;
      item.hashPercentage = percentage;
      props.onHashProgress?.(item, percentage);
      emit("hash-progress", item, percentage);
    });
    if ((item.status as FileUploadStatus) === "cancelled") return;
    
    item.hash = hash;
    item.hashPercentage = 100;
    setupSse(item);

    // 校验
    const { shouldUpload, uploadedChunks = [] } = await verifyUpload(
      item.file.name,
      item.hash,
    );
    if ((item.status as FileUploadStatus) === "cancelled") return;
    
    props.onVerified?.(item, !!shouldUpload, uploadedChunks);
    emit("verified", item, !!shouldUpload, uploadedChunks);

    // 秒传逻辑
    if (!shouldUpload) {
      item.status = "success";
      item.totalPercentage = 100;
      props.onComplete?.(item);
      emit("complete", item);
      return;
    }

    // 初始化切片状态
    item.chunks = fileChunkList.map(({ file }, index) => ({
      fileHash: item.hash,
      index,
      chunkHash: index.toString(),
      chunk: file,
      size: file.size,
      percentage: uploadedChunks.includes(`${index}`) ? 100 : 0,
      status: uploadedChunks.includes(`${index}`) ? "success" : "wait",
    }));
    updateTotalPercentage(item);

    // 开始上传切片
    item.status = "uploading";
    await uploadChunks(item, uploadedChunks);
  } catch (e) {
    if ((item.status as FileUploadStatus) === "cancelled") return;
    item.status = "error";
    props.onError?.(item, e);
    emit("error", item, e);
  }
};

/**
 * 规范化文件输入
 * 支持 Array<File>, FileList, Event
 * @param input 文件输入
 * @returns {File[]} 文件数组
 */
const normalizeFiles = (input: File[] | FileList | Event) => {
  if (input instanceof Event) {
    const target = input.target as HTMLInputElement | null;
    return target?.files ? Array.from(target.files) : [];
  }
  if (Array.isArray(input)) {
    return input;
  }
  return Array.from(input);
};

/**
 * 多文件上传入口
 * 处理文件列表并启动并发上传
 * @param files 文件列表
 */
const uploadFiles = async (files: File[] | FileList | Event) => {
  const list = normalizeFiles(files);
  if (!list.length) return;

  // 构建初始状态对象
  const items = list.map((file) => ({
    id: createFileId(),
    file,
    hash: "",
    status: "wait" as FileUploadStatus,
    hashPercentage: 0,
    totalPercentage: 0,
    chunks: [],
    controllers: [],
    eventSource: null,
  }));

  // 关键修正：必须使用 fileList.value 推入后返回的响应式代理对象
  // 否则后续修改 item 属性不会触发视图更新
  const startIndex = fileList.value.length;
  fileList.value.push(...items);
  const reactiveItems = fileList.value.slice(startIndex);

  // 并发执行多个文件的上传流程
  await Promise.all(reactiveItems.map((item) => uploadSingleFile(item)));
};

/**
 * 插槽使用的上传入口
 */
const handleFilesUpload = async (files: File[] | FileList | Event) => {
  await uploadFiles(files);
};

/**
 * 原生 input change 事件处理
 */
const handleInputChange = async (event: Event) => {
  await handleFilesUpload(event);
  const input = event.target as HTMLInputElement | null;
  if (input) input.value = "";
};

/**
 * 触发文件选择弹窗
 */
const openFileDialog = () => {
  fileInputRef.value?.click();
};

/**
 * 暂停指定文件的上传
 * @param fileId 文件ID
 */
const handlePause = (fileId: string) => {
  const item = fileList.value.find((file) => file.id === fileId);
  if (!item || item.status !== "uploading") return;
  item.status = "paused";
  // 中止所有进行中的请求
  item.controllers.forEach((controller) => controller.abort());
  item.controllers = [];
  props.onPaused?.(item);
  emit("paused", item);
};

/**
 * 恢复指定文件的上传
 * @param fileId 文件ID
 */
const handleResume = async (fileId: string) => {
  const item = fileList.value.find((file) => file.id === fileId);
  if (!item || item.status !== "paused") return;

  // 如果还未计算完 Hash，重新走完整流程
  if (!item.hash) {
    await uploadSingleFile(item);
    return;
  }

  // 恢复状态并重新校验（断点续传）
  item.status = "uploading";
  const { uploadedChunks = [] } = await verifyUpload(item.file.name, item.hash);

  // 更新切片状态
  item.chunks = item.chunks.map((chunk) => {
    if (uploadedChunks.includes(chunk.chunkHash)) {
      return {
        ...chunk,
        percentage: 100,
        status: "success" as ChunkUploadStatus,
      };
    }
    return {
      ...chunk,
      percentage: chunk.status === "success" ? 100 : 0,
      status: "wait" as ChunkUploadStatus,
    };
  });
  updateTotalPercentage(item);

  // 继续上传剩余切片
  await uploadChunks(item, uploadedChunks);
  props.onResumed?.(item);
  emit("resumed", item);
};

/**
 * 取消指定文件的上传
 * 清理资源并通知后端
 * @param fileId 文件ID
 */
const handleCancel = async (fileId: string) => {
  const index = fileList.value.findIndex((file) => file.id === fileId);
  if (index === -1) return;
  const item = fileList.value[index];
  if (!item) return;
  if (
    item.status === "success" ||
    item.status === "error" ||
    item.status === "hashing"
  )
    return;

  // 1. 设置状态为 cancelled，防止并发调度器继续启动新任务
  item.status = "cancelled";

  // 2. 停止正在进行的任务
  // 修正：不再检查 oldStatus，只要有 controllers 就尝试中止，确保彻底取消
  if (item.controllers.length > 0) {
    item.controllers.forEach((controller) => controller.abort());
    item.controllers = [];
  }
  
  // 关闭 SSE 连接
  if (item.eventSource) {
    item.eventSource.close();
    item.eventSource = null;
  }

  // 3. 调用后端取消接口（仅当已开始上传且有hash时）
  if (item.hash) {
    try {
      const client = createClient();
      await client.post(props.cancelUrl, {
        fileHash: item.hash,
        filename: item.file.name,
      });
    } catch (e) {
      console.warn("Cancel request failed:", e);
    }
  }

  // 4. 触发事件
  props.onCancel?.(item);
  emit("cancel", item);

  // 5. 从列表中移除
  fileList.value.splice(index, 1);
};

/**
 * 删除文件记录（仅已完成或失败）
 * @param fileId 文件ID
 */
const handleRemove = (fileId: string) => {
  const index = fileList.value.findIndex((file) => file.id === fileId);
  if (index === -1) return;
  const item = fileList.value[index];
  if (!item) return;
  if (item.status !== "success" && item.status !== "error") return;
  fileList.value.splice(index, 1);
};

/**
 * 获取单个文件的状态对象
 * @param fileId 文件ID
 */
const getFileState = (fileId: string) => {
  return fileList.value.find((item) => item.id === fileId);
};

/**
 * 获取单个切片的状态对象
 * @param fileId 文件ID
 * @param chunkIndex 切片索引
 */
const getChunkState = (fileId: string, chunkIndex: number) => {
  const item = fileList.value.find((file) => file.id === fileId);
  if (!item) return;
  return item.chunks.find((chunk) => chunk.index === chunkIndex);
};

// 暴露给父组件的 API
defineExpose<UploadExpose>({
  uploadFiles,
  pauseUpload: handlePause,
  resumeUpload: handleResume,
  cancelUpload: handleCancel,
  fileList,
  getFileState,
  getChunkState,
});

/**
 * ==========================================
 * 生命周期及监听 (Lifecycle & Listeners)
 * ==========================================
 */

/**
 * 组件卸载时清理资源
 */
onUnmounted(() => {
  fileList.value.forEach((item) => {
    item.controllers.forEach((controller) => controller.abort());
    item.controllers = [];
    item.eventSource?.close();
    item.eventSource = null;
  });
});
</script>

<style scoped>
.upload-root {
  width: 100%;
}
.upload-panel {
  width: 720px;
  margin: 40px auto;
  text-align: left;
}
.upload-trigger {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
.file-input {
  display: none;
}
.btn {
  border-radius: 6px;
  border: 1px solid #d0d0d0;
  padding: 6px 14px;
  background: #ffffff;
  cursor: pointer;
}
.btn:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}
.btn.danger {
  color: #ef4444;
  border-color: #fca5a5;
  background-color: #fef2f2;
}
.btn.danger:hover:not(:disabled) {
  background-color: #ef4444;
  color: #fff;
  border-color: #ef4444;
}
.file-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.file-item {
  border: 1px solid #e6e6e6;
  border-radius: 8px;
  padding: 12px;
}
.file-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.file-name {
  font-weight: 600;
}
.file-status {
  font-size: 12px;
  color: #666;
}
.progress-row {
  display: grid;
  grid-template-columns: 50px 1fr 50px;
  align-items: center;
  gap: 8px;
  margin: 6px 0;
}
.label {
  font-size: 12px;
  color: #666;
}
.progress {
  height: 8px;
  background: #f0f0f0;
  border-radius: 4px;
  overflow: hidden;
}
.progress-bar {
  height: 100%;
  background: #3b82f6;
}
.progress-bar.success {
  background: #22c55e;
}
.value {
  font-size: 12px;
  text-align: right;
  color: #444;
}
.file-actions {
  margin-top: 8px;
  display: flex;
  gap: 8px;
}
.chunk-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 10px;
}
.chunk-cell {
  width: 12px;
  height: 12px;
  background: #e0e0e0;
  border-radius: 2px;
}
.chunk-cell.uploading {
  background: #3b82f6;
}
.chunk-cell.success {
  background: #22c55e;
}
.chunk-cell.error {
  background: #ef4444;
}
</style>
