;; ══════════════════════════════════════════════════════════════
;; 💘 cube-init.el — 魔方的 init file (等价于 .emacs.d/init.el)
;;   服务启动时载入; 这里 defun 的函数 = 方块 (action=#fn:名字)
;; ══════════════════════════════════════════════════════════════

;; —— 问候: 演示 变量插值 + message(=toast) ——
(defun cube-hello (name)
  "向 NAME 问候, 带上当前时间变量."
  (message "你好 %s! 现在 %s (%s)" name (var "datetime") (var "weekday")))

;; —— 选中块盖时间戳: 演示 改写树自身 ——
(defun cube-stamp (ctx)
  "把当前选中块的标签改为当前时间."
  (let ((label (format "%s" (var "datetime")))
        (path (ctx-path ctx)))
    (block-set path label label)
    (save-tree)
    (message "⏱ 已盖时间戳: %s" label)))

;; —— 健康面板: 演示 elisp 生成预置树 (零代码新预置) ——
(defun cube-health-tree ()
  (mk-node "健康"
           (list (list (concat "🕐 " (var "time")) "#var:time")
                 (list (concat "⏱ 运行 " (var "uptime")) "#var:uptime")
                 (list (concat "🧊 " (var "blocks") " 块") "#var:blocks")
                 (list (concat "🖥 " (var "host")) "#var:host"))))

;; —— 批量改名: 演示遍历 + 系统调用 ——
(defun cube-rename-face (face prefix)
  "给 FACE 面所有非空块标签加前缀 PREFIX."
  (let ((n 0) (i 1) (b nil))
    (while (<= i 9)
      (setq b (block-get (format "%s%d" face i)))
      (when b
        (block-set (format "%s%d" face i)
                   (concat prefix (or (get b "label") ""))
                   (or (get b "action") ""))
        (setq n (+ n 1)))
      (setq i (+ i 1)))
    (save-tree)
    (message "已给 %s 面 %d 块加前缀 %s" face n prefix)))

;; —— hook 示例: 每次执行音效方块时说一句 ——
(add-hook 'execute-hook
          (lambda (ctx)
            (when (and (get ctx "action")
                       (string-match-p "^#sound:" (get ctx "action")))
              (message "🔊 %s" (or (get ctx "label") "")))))

;; 简单的 string-match-p (elisp 有, 这里补上以防万一)
(defun string-match-p (regex str)
  (if (js-includes str regex) t nil))
