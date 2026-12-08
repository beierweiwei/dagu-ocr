---
status: 待审核
updated: 2026-11-24
---

# Playwright 的 addInitScript 函数在页面里执行，不能引用模块常量

## 约束

`page.addInitScript(fn, arg)` 传入的 `fn` 会被序列化后在页面里执行，只能使用自己的参数和页面里的全局对象。模块作用域的常量、导入的函数一律不可用，引用了就是 `ReferenceError`。

需要给替身用的固定值，要么写成函数体内的字面量，要么通过第二个参数 `arg` 传进去。

## 原因与后果

引用模块常量不会在加载时报错，而是在页面初始化时抛 `ReferenceError`。如果替身函数的调用处有兜底逻辑（例如失败时返回「文件不可用」），异常会被吞掉，表现成「流程进入了错误状态」，直接原因是看不出来的。

后果：本项目两次因此整批用例失败，排查时先怀疑了行尾、宿主行为，绕了弯。

排查方法：看失败用例的页面快照（`test-results/**/error-context.md`）确认页面停在哪个状态，再用一个临时 spec 把替身函数单独调用一次看是否抛错。两个字面量需要保持一致时，用一条断言把它们对上。

## 来源

- 本项目：`tests/pages/TransferPage.ts`、`tests/pages/CaptureOverlayPage.ts` 里的替身。
