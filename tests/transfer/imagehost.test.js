import { describe, expect, it } from 'vitest';
import { normalizeConfig, normalizeTarget, targetAuthLabel, targetDestination, validateTarget } from '../../transfer/src/core/targets.js';
import {
  DEFAULT_FILE_FIELD,
  UPLOAD_TIMEOUT_MS,
  buildImageHostRequest,
  describeImageHostFailure,
  extractImageUrl,
  parseHeadersProblem,
  valueAtPath
} from '../../transfer/src/core/imagehost.js';
import { IMAGEHOST_TARGET } from './fakes.js';

const SOURCE = { path: 'C:\\Temp\\dagu-transfer\\截图-20261124-090507-abc123.png', name: '截图-20261124-090507-abc123.png' };

describe('图床目标的归一化与校验', () => {
  it('图床字段属于该类型：去掉首尾空白；不属于该类型的目标没有这些字段；Token 不进归一化产物', () => {
    const target = normalizeTarget({ type: 'imagehost', name: ' 图床 ', api: ' https://img.example.com/upload ', token: ' tk ' });
    expect(target).toMatchObject({ type: 'imagehost', name: '图床', api: 'https://img.example.com/upload' });
    // Token 是密钥：归一化（也就是写偏好文档）的产物里没有它，由 pickPasswords/withPasswords 单独搬运
    expect(target).not.toHaveProperty('token');
    expect(normalizeTarget({ type: 'ssh', target: 'nas' }).api).toBeUndefined();
    expect(normalizeTarget({ type: 'local', dir: 'D:\\a' }).token).toBeUndefined();
  });

  it('API 地址必填且必须以 http(s):// 开头', () => {
    expect(validateTarget({ ...IMAGEHOST_TARGET, api: '' }).api).toBe('请填写 API 地址');
    expect(validateTarget({ ...IMAGEHOST_TARGET, api: 'img.example.com/upload' }).api).toBe('必须以 http:// 或 https:// 开头');
    expect(validateTarget({ ...IMAGEHOST_TARGET, api: 'ftp://img.example.com' }).api).toBe('必须以 http:// 或 https:// 开头');
    expect(validateTarget({ ...IMAGEHOST_TARGET, api: 'http://127.0.0.1:4173/upload' }).api).toBeUndefined();
  });

  it('Token 可选，但不能包含换行或控制字符', () => {
    expect(validateTarget({ ...IMAGEHOST_TARGET, token: '' }).token).toBeUndefined();
    expect(validateTarget({ ...IMAGEHOST_TARGET, token: 'a\nb' }).token).toBe('Token 不能包含换行或控制字符');
    expect(validateTarget({ ...IMAGEHOST_TARGET, token: 'Bearer xyz&%中文' }).token).toBeUndefined();
  });

  it('高级选项各自校验：参数名没有空白，自定义头必须是字符串对 JSON，前缀也要是 http(s) 地址', () => {
    expect(validateTarget({ ...IMAGEHOST_TARGET, fileNameField: 'my file' }).fileNameField).toBe('文件参数名不能包含空格或控制字符');
    expect(validateTarget({ ...IMAGEHOST_TARGET, fileNameField: 'file\n' }).fileNameField).toBe('文件参数名不能包含空格或控制字符');
    expect(validateTarget({ ...IMAGEHOST_TARGET, fileNameField: 'image' }).fileNameField).toBeUndefined();
    expect(validateTarget({ ...IMAGEHOST_TARGET, customHeaders: '{"X-API-Key": "k"}' }).customHeaders).toBeUndefined();
    expect(validateTarget({ ...IMAGEHOST_TARGET, customHeaders: 'X-API-Key: k' }).customHeaders).toBe('必须是 JSON 对象，键和值都是字符串');
    expect(validateTarget({ ...IMAGEHOST_TARGET, customHeaders: '{"a": 1}' }).customHeaders).toBe('必须是 JSON 对象，键和值都是字符串');
    expect(validateTarget({ ...IMAGEHOST_TARGET, customHeaders: '[1]' }).customHeaders).toBe('必须是 JSON 对象，键和值都是字符串');
    expect(validateTarget({ ...IMAGEHOST_TARGET, responsePath: 'data.links.url' }).responsePath).toBeUndefined();
    expect(validateTarget({ ...IMAGEHOST_TARGET, responsePath: 'data\n.url' }).responsePath).toBe('地址路径不能包含换行或控制字符');
    expect(validateTarget({ ...IMAGEHOST_TARGET, urlPrefix: 'https://cdn.example.com' }).urlPrefix).toBeUndefined();
    expect(validateTarget({ ...IMAGEHOST_TARGET, urlPrefix: 'cdn.example.com' }).urlPrefix).toBe('必须以 http:// 或 https:// 开头');
  });

  it('读出来的配置丢弃不合法的图床目标', () => {
    const config = normalizeConfig({
      targets: [
        { type: 'imagehost', name: '没地址', api: '' },
        { type: 'imagehost', name: '坏头', api: 'https://a.example.com/up', customHeaders: 'not-json' },
        { type: 'imagehost', name: '好的', api: 'https://a.example.com/up' }
      ]
    });
    expect(config.targets.map((target) => target.name)).toEqual(['好的']);
  });

  it('真实读取路径不丢合法的图床目标：dbStorage 里的配置读出来原样保留（2026-12-05 走查回归）', () => {
    // 场景：旧版（插件中心正式版 v1.0.0）读同一份配置时会把 imagehost 当未知类型丢弃；
    // 新版必须原样保留合法目标，「上次使用」指向图床时也不能失效。
    const config = normalizeConfig({
      targets: [
        { type: 'local', name: '本地图片', dir: 'D:\\Pictures\\截图' },
        { type: 'imagehost', name: '示例图床', api: 'https://img.example.com/api/upload', responsePath: 'data.links.url' }
      ],
      downloadDir: 'D:\\Downloads',
      lastUsedId: '',
      syncSecrets: false
    });
    expect(config.targets.map((target) => `${target.type}:${target.name}`)).toEqual(['local:本地图片', 'imagehost:示例图床']);
    const kept = config.targets[1];
    expect(kept).toMatchObject({ api: 'https://img.example.com/api/upload', responsePath: 'data.links.url' });
    expect(kept).not.toHaveProperty('token');
    // 「上次使用」是图床时同样保留
    const withLastUsed = normalizeConfig({
      targets: [{ id: 't-img', type: 'imagehost', name: '示例图床', api: 'https://img.example.com/api/upload' }],
      downloadDir: '',
      lastUsedId: 't-img',
      syncSecrets: false
    });
    expect(withLastUsed.targets).toHaveLength(1);
    expect(withLastUsed.lastUsedId).toBe('t-img');
  });

  it('展示：图床显示 API 域名，徽标是「图床」', () => {
    expect(targetDestination(IMAGEHOST_TARGET)).toBe('img.example.com');
    expect(targetDestination({ ...IMAGEHOST_TARGET, api: 'https://img.example.com:8443/upload' })).toBe('img.example.com:8443');
    expect(targetAuthLabel(IMAGEHOST_TARGET)).toBe('图床');
    expect(targetAuthLabel({ type: 'local', dir: 'D:\\a' })).toBe('');
  });
});

describe('图床请求的构造', () => {
  it('默认 multipart：参数名 file、Token 进 Authorization 头，超时 45 秒', () => {
    const request = buildImageHostRequest({ target: { ...IMAGEHOST_TARGET, token: 'img-token-123' }, source: SOURCE, timeoutMs: UPLOAD_TIMEOUT_MS });
    expect(request).toEqual({
      url: 'https://img.example.com/api/upload',
      headers: { Authorization: 'Bearer img-token-123' },
      fileField: 'file',
      filePath: SOURCE.path,
      fileName: SOURCE.name,
      timeoutMs: 45000
    });
    expect(DEFAULT_FILE_FIELD).toBe('file');
    // 图床上传 45 秒超时（网络不可达时不让用户白等两分钟；SSH 传输另有 120 秒）
    expect(UPLOAD_TIMEOUT_MS).toBe(45000);
  });

  it('没填 Token 就不带 Authorization；填了参数名则以填的为准', () => {
    const request = buildImageHostRequest({ target: { ...IMAGEHOST_TARGET, fileNameField: ' image ' }, source: SOURCE });
    expect(request.headers).toEqual({});
    expect(request.fileField).toBe('image');
    expect(request.timeoutMs).toBeUndefined();
  });

  it('自定义请求头覆盖默认头：写了自己的 Authorization 就不再发 Bearer Token', () => {
    const target = { ...IMAGEHOST_TARGET, token: 'img-token-123', customHeaders: '{"Authorization": "Bearer other", "X-API-Key": "k1"}' };
    const request = buildImageHostRequest({ target, source: SOURCE });
    expect(request.headers).toEqual({ Authorization: 'Bearer other', 'X-API-Key': 'k1' });
    expect(JSON.stringify(request.headers)).not.toContain('img-token-123');
  });

  it('坏的请求头 JSON 按空处理：校验阶段已经拦截，这里不再抛错', () => {
    const request = buildImageHostRequest({ target: { ...IMAGEHOST_TARGET, customHeaders: 'not-json' }, source: SOURCE });
    expect(request.headers).toEqual({});
  });
});

describe('从返回里找图片地址', () => {
  const cases = [
    // [返回 JSON，期望地址]：覆盖常见图床的返回结构，逐个自动尝试。
    [{ data: { url: 'https://a/1.png' } }, 'https://a/1.png'],
    [{ data: { links: { url: 'https://a/2.png' } } }, 'https://a/2.png'],
    [{ data: { link: 'https://a/3.png' } }, 'https://a/3.png'],
    [{ data: { data: { url: 'https://a/4.png' } } }, 'https://a/4.png'],
    [{ url: 'https://a/5.png' }, 'https://a/5.png'],
    [{ src: 'https://a/6.png' }, 'https://a/6.png'],
    [{ image: { url: 'https://a/7.png' } }, 'https://a/7.png'],
    [{ data: { image: { url: 'https://a/8.png' } } }, 'https://a/8.png'],
    [{ images: [{ url: 'https://a/9.png' }] }, 'https://a/9.png'],
    [{ data: { images: [{ url: 'https://a/10.png' }] } }, 'https://a/10.png']
  ];

  it.each(cases)('自动识别常见结构：%j', (body, expected) => {
    expect(extractImageUrl(JSON.stringify(body), { api: 'https://api.example.com/up' }).url).toBe(expected);
  });

  it('认不出的结构找不到地址；不是 JSON 也一样', () => {
    expect(extractImageUrl(JSON.stringify({ code: 200, message: 'ok' }), {}).url).toBe('');
    expect(extractImageUrl('好的，上传成功了', {}).url).toBe('');
    expect(extractImageUrl('', {})).toEqual({ url: '' });
  });

  it('纯文本响应：一行以 http(s):// 开头的文本直接作为地址（catbox 形态）', () => {
    expect(extractImageUrl('https://litter.catbox.moe/abc.png', {}).url).toBe('https://litter.catbox.moe/abc.png');
    expect(extractImageUrl('https://files.catbox.moe/abc.png\n', {}).url).toBe('https://files.catbox.moe/abc.png');
    expect(extractImageUrl('\r\nhttps://files.catbox.moe/xyz.jpg\r\n', {}).url).toBe('https://files.catbox.moe/xyz.jpg');
    // 纯文本优先于 JSON 解析：以 http 开头的文本不会再当 JSON 试
    expect(extractImageUrl('https://files.catbox.moe/abc.png', { responsePath: 'data.url' }).url).toBe('https://files.catbox.moe/abc.png');
    // 非地址开头的纯文本仍然找不到
    expect(extractImageUrl('上传完成 https://x/a.png', {}).url).toBe('');
  });

  it('高级里指定了地址路径就以它为准，找不到也不再尝试其它路径', () => {
    const body = JSON.stringify({ result: { full: 'https://a/custom.png' }, data: { url: 'https://a/default.png' } });
    expect(extractImageUrl(body, { responsePath: 'result.full' }).url).toBe('https://a/custom.png');
    expect(extractImageUrl(body, { responsePath: 'result.missing' }).url).toBe('');
  });

  it('数组下标两种写法都认：点分与 [n]', () => {
    const body = JSON.stringify({ data: { list: [{ target: 'https://a/x.png' }] } });
    expect(extractImageUrl(body, { responsePath: 'data.list.0.target' }).url).toBe('https://a/x.png');
    expect(extractImageUrl(body, { responsePath: 'data.list[0].target' }).url).toBe('https://a/x.png');
  });

  it('相对地址拼前缀：填了地址前缀用前缀，没填拼 API 域名', () => {
    const body = JSON.stringify({ data: { url: '/i/2026/abc.png' } });
    expect(extractImageUrl(body, { api: 'https://api.example.com/up' }).url).toBe('https://api.example.com/i/2026/abc.png');
    expect(extractImageUrl(body, { api: 'https://api.example.com/up', urlPrefix: 'https://cdn.example.com/img' }).url)
      .toBe('https://cdn.example.com/img/i/2026/abc.png');
    expect(extractImageUrl(body, { api: 'https://api.example.com/up', urlPrefix: 'https://cdn.example.com/' }).url)
      .toBe('https://cdn.example.com/i/2026/abc.png');
  });

  it('取值辅助：路径上任何一步不是对象或数组都取不到', () => {
    expect(valueAtPath({ a: { b: 'text' } }, 'a.b')).toBe('text');
    expect(valueAtPath({ a: 'text' }, 'a.b')).toBeUndefined();
    expect(valueAtPath(null, 'a')).toBeUndefined();
    expect(valueAtPath({ a: { b: 1 } }, 'a.b')).toBeUndefined();
  });
});

describe('图床失败的翻译', () => {
  it('认证失败、接口不存在按状态码翻译', () => {
    expect(describeImageHostFailure({ status: 401 })).toBe('图床认证失败：请检查 Token');
    expect(describeImageHostFailure({ status: 403 })).toBe('图床认证失败：请检查 Token');
    expect(describeImageHostFailure({ status: 404 })).toBe('接口地址不存在，请检查 API 地址');
    // 网关对 POST 返回 405：地址路径不对，引导核对 API 地址（imgloc 走查实例）
    expect(describeImageHostFailure({ status: 405, body: '<html><head><title>405 Not Allowed</title></head><body><hr><center>openresty</center></body></html>' }))
      .toBe('这个接口不接受上传请求（HTTP 405），请核对图床的 API 地址');
  });

  it('其它 HTTP 状态摘取返回里的原因片段，不带请求头', () => {
    const body = JSON.stringify({ message: '文件类型不允许' });
    expect(describeImageHostFailure({ status: 400, body })).toBe('图床拒绝上传（HTTP 400）：文件类型不允许。常见原因：文件参数名与图床要求不符，可在高级选项里设置');
    expect(describeImageHostFailure({ status: 413, body: '' })).toBe('图床拒绝上传（HTTP 413）。常见原因：文件参数名与图床要求不符，可在高级选项里设置');
    expect(describeImageHostFailure({ status: 500, body: 'boom' })).toBe('图床拒绝上传（HTTP 500）：boom');
    expect(describeImageHostFailure({ status: 500 })).toBe('图床拒绝上传（HTTP 500）');
    // ImgBB 式的错误结构：error 是对象，message 嵌在里面
    expect(describeImageHostFailure({ status: 400, body: JSON.stringify({ status_code: 400, error: { message: 'Invalid API v1 key.', code: 100 } }) }))
      .toBe('图床拒绝上传（HTTP 400）：Invalid API v1 key.。常见原因：文件参数名与图床要求不符，可在高级选项里设置');
    // JSON 里没有 message 字段时摘正文开头；HTML 错误页提取标题而不是吐标签碎片
    expect(describeImageHostFailure({ status: 502, body: '网关错误' })).toBe('图床拒绝上传（HTTP 502）：网关错误');
    expect(describeImageHostFailure({ status: 502, body: '<html><head><title>502 Bad Gateway</title></head></html>' }))
      .toBe('图床拒绝上传（HTTP 502）：502 Bad Gateway');
  });

  it('网络与超时按错误分类翻译；文案里不含 Token', () => {
    expect(describeImageHostFailure({ reason: 'timeout' })).toBe('上传超时：网络不可达或图床响应过慢，请检查网络后重试');
    expect(describeImageHostFailure({ reason: 'network', message: 'getaddrinfo ENOTFOUND img.invalid' })).toBe('无法解析图床域名，请检查 API 地址或网络');
    expect(describeImageHostFailure({ reason: 'network', message: 'connect ECONNREFUSED 127.0.0.1:1' })).toBe('连接被拒绝，请检查 API 地址和端口');
    expect(describeImageHostFailure({ reason: 'network', message: 'socket hang up' })).toBe('连接中断，请检查网络后重试');
    expect(describeImageHostFailure({ reason: 'network', message: 'CERT_HAS_EXPIRED' })).toBe('证书校验失败，请检查图床的 HTTPS 配置');
    expect(describeImageHostFailure({ reason: 'network', message: 'weird' })).toBe('网络失败：weird');
    expect(describeImageHostFailure({ reason: 'read-file' })).toBe('待分享的文件已不可用，请重新分享');
    expect(describeImageHostFailure({ reason: 'bad-url' })).toBe('API 地址不合法，必须以 http:// 或 https:// 开头');
    expect(describeImageHostFailure({ reason: 'network', message: 'ECONNREFUSED 127.0.0.1:1' }))
      .not.toContain('img-token-123');
  });

  it('自定义请求头 JSON 的问题提示与校验共用一套文案', () => {
    expect(parseHeadersProblem('')).toBe('');
    expect(parseHeadersProblem('{"a": "b"}')).toBe('');
    expect(parseHeadersProblem('{"a"}')).toBe('必须是 JSON 对象，键和值都是字符串');
  });
});
