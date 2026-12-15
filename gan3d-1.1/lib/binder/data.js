// ================================================================
// lib/binder/data.js — // 静态数据: 预设动作库/哲学家概念库/交互词库/路径库/AI技巧/分类 pills
// 由 scripts/split-binder.py 自动切分 (行为零变化重构)
// ================================================================

// 3. PREDEFINED ACTIONS (grouped by category)
// ================================================================
const PREDEFINED_ACTIONS = [
  // ---- 导航 ----
  { action: 'Ctrl+Tab',        label: '切换标签',          category: '导航' },
  { action: 'Ctrl+Shift+Tab',  label: '反向切换标签',      category: '导航' },
  { action: 'Ctrl+t',          label: '新标签页',          category: '导航' },
  { action: 'Ctrl+w',          label: '关闭标签',          category: '导航' },
  { action: 'Ctrl+Shift+t',    label: '恢复关闭的标签',    category: '导航' },
  { action: 'Alt+Left',        label: '后退',              category: '导航' },
  { action: 'Alt+Right',       label: '前进',              category: '导航' },
  { action: 'Ctrl+l',          label: '聚焦地址栏',        category: '导航' },
  { action: 'Ctrl+r',          label: '刷新页面',          category: '导航' },
  { action: 'Shift+Tab',       label: '反向Tab',           category: '导航' },
  // ---- 编辑 ----
  { action: 'Ctrl+z',          label: '撤销',              category: '编辑' },
  { action: 'Ctrl+Shift+z',    label: '重做',              category: '编辑' },
  { action: 'Ctrl+x',          label: '剪切',              category: '编辑' },
  { action: 'Ctrl+c',          label: '复制',              category: '编辑' },
  { action: 'Ctrl+v',          label: '粘贴',              category: '编辑' },
  { action: 'Ctrl+a',          label: '全选',              category: '编辑' },
  { action: 'Ctrl+s',          label: '保存',              category: '编辑' },
  { action: 'Ctrl+f',          label: '查找',              category: '编辑' },
  { action: 'Ctrl+h',          label: '查找替换',          category: '编辑' },
  { action: 'Ctrl+o',          label: '打开文件',          category: '编辑' },
  // ---- 系统 ----
  { action: 'Ctrl+Alt+Q',      label: '体视角模式',        category: '系统' },
  { action: 'Ctrl+Alt+V',      label: '视角切换',          category: '系统' },
  { action: 'Ctrl+Alt+U',      label: '选U面',             category: '系统' },
  { action: 'Ctrl+Alt+F',      label: '选F面',             category: '系统' },
  { action: 'Ctrl+Alt+L',      label: '选L面',             category: '系统' },
  { action: 'Ctrl+Alt+R',      label: '选R面',             category: '系统' },
  { action: 'Ctrl+Alt+B',      label: '选B面',             category: '系统' },
  { action: 'Ctrl+Alt+D',      label: '选D面',             category: '系统' },
  { action: 'Ctrl+Alt+0',      label: '插槽0',             category: '系统' },
  { action: 'Ctrl+Alt+1',      label: '插槽1',             category: '系统' },
  { action: 'Ctrl+Alt+2',      label: '插槽2',             category: '系统' },
  { action: 'Ctrl+Alt+3',      label: '插槽3',             category: '系统' },
  { action: 'Ctrl+Alt+4',      label: '插槽4',             category: '系统' },
  { action: 'Ctrl+Alt+5',      label: '插槽5',             category: '系统' },
  { action: 'Ctrl+Alt+6',      label: '插槽6',             category: '系统' },
  { action: 'Ctrl+Alt+7',      label: '插槽7',             category: '系统' },
  { action: 'Ctrl+Alt+8',      label: '插槽8',             category: '系统' },
  { action: 'Ctrl+Alt+9',      label: '插槽9',             category: '系统' },
  // ---- 策略模式系统命令 ----
  { action: '!vocabCompare',    label: '对比概念',          category: '系统' },
  { action: '!vocabConnect',    label: '连接概念',          category: '系统' },
  { action: '!vocabAssociate',  label: '联想概念',          category: '系统' },
  { action: '!vocabSwap',       label: '交换概念',          category: '系统' },
  { action: '!vocabSwapMode',   label: '交换模式',          category: '系统' },
  { action: '!vocabClear',      label: '清除选择',          category: '系统' },
  { action: '!gridRepeat',      label: '重复上次点击',      category: '系统' },
  { action: '!repeatLast',      label: '重复上次命令',      category: '系统' },
  { action: '!orchestrate',     label: '编排输出',          category: '系统' },
  { action: '!toggleBindMode',   label: '绑定模式',          category: '系统' },
  { action: '!toggleExpandAll',   label: '展开/折叠全部',     category: '系统' },
  { action: '!toggleSlotMode',    label: '训练模式',      category: '系统' },
  { action: '!toggleSingleMode',   label: '单键模式',      category: '系统' },
  { action: '!toggleQuickBind',   label: '快绑模式',      category: '系统' },
  { action: '!toggleRecordMode',  label: '录入模式',      category: '系统' },
  { action: '!soulInject',     label: '灵魂注入',          category: '系统' },
  { action: '!backToAction',  label: '返回动作模式',      category: '系统' },
  { action: '!toggleActionMode', label: '动作模式',      category: '系统' },
  { action: '!toggleInteractMode', label: '交互模式',      category: '系统' },
  { action: '!toggleEmacsMode', label: 'Emacs 模式',      category: '系统' },
  { action: '!toggleBoardMode', label: '📱 安卓模式',      category: '系统' },
  { action: '!toggleBlindMode', label: '盲人模式',          category: '系统' },
  { action: '!speakState',    label: '朗读状态',          category: '系统' },
  { action: '!readPage',     label: '朗读页面',          category: '系统' },
  { action: '!saveConfig',        label: '保存配置',          category: '系统' },
  { action: '!disconnect-cube',   label: '🔌 断开后台服务',   category: '系统' },
  { action: '!reconnect-cube',    label: '🔁 连接/重启服务',  category: '系统' },
  { action: '!toggleWinMode',     label: '🧊 窗口模式',       category: '系统' },
  // ---- Ctrl+Alt+G (网格模式) ----
  { action: 'Ctrl+Alt+G',      label: '切换网格模式',      category: '按键' },
  // ---- 按键 ----
  { action: 'Return',          label: '回车',              category: '按键' },
  { action: 'Escape',          label: '退出/取消',         category: '按键' },
  { action: 'Tab',             label: '制表/补全',         category: '按键' },
  { action: 'BackSpace',       label: '退格删除',          category: '按键' },
  { action: 'Delete',          label: '向前删除',          category: '按键' },
  { action: 'Space',           label: '空格',              category: '按键' },
  { action: 'Up',              label: '↑ 上',              category: '按键' },
  { action: 'Down',            label: '↓ 下',              category: '按键' },
  { action: 'Left',            label: '← 左',              category: '按键' },
  { action: 'Right',           label: '→ 右',              category: '按键' },
  { action: 'Home',            label: '行首 Home',         category: '按键' },
  { action: 'End',             label: '行尾 End',          category: '按键' },
  { action: 'Page_Up',         label: '上页 PgUp',         category: '按键' },
  { action: 'Page_Down',       label: '下页 PgDn',         category: '按键' },
  { action: 'Insert',          label: '插入/覆盖',         category: '按键' },
  // ---- 组合键 ----
  { action: 'Ctrl+Shift+c',    label: 'Ctrl+Shift+C',      category: '组合键' },
  { action: 'Ctrl+Shift+v',    label: 'Ctrl+Shift+V',      category: '组合键' },
  { action: 'Ctrl+Shift+n',    label: '隐私/新窗口',       category: '组合键' },
  { action: 'Alt+F4',          label: '关闭窗口',          category: '组合键' },
  { action: 'Alt+Tab',         label: '切换应用',          category: '组合键' },
  { action: 'Super+d',         label: '显示桌面',          category: '组合键' },
  { action: 'Super+l',         label: '锁屏',              category: '组合键' },
  { action: 'Super+e',         label: '文件管理器',        category: '组合键' },
  { action: 'Ctrl+Alt+t',      label: '打开终端',          category: '组合键' },
  // ---- Git ----
  { action: '=git status',         label: 'git status',        category: 'Git' },
  { action: '=git commit -m ""',   label: 'git commit',        category: 'Git' },
  { action: '=git push',           label: 'git push',          category: 'Git' },
  { action: '=git pull',           label: 'git pull',          category: 'Git' },
  { action: '=git branch',         label: 'git branch',        category: 'Git' },
  { action: '=git checkout ',      label: 'git checkout',      category: 'Git' },
  { action: '=git diff',           label: 'git diff',          category: 'Git' },
  { action: '=git log --oneline',  label: 'git log',           category: 'Git' },
  { action: '=git stash',          label: 'git stash',         category: 'Git' },
  { action: '=git merge',          label: 'git merge',         category: 'Git' },
  // ---- Emacs ----
  { action: 'Alt+x',          label: 'M-x smex 命令',      category: 'Emacs' },
  { action: 'Ctrl+z',         label: '切换输入法',           category: 'Emacs' },
  { action: 'Alt+o',          label: '其他窗口',            category: 'Emacs' },
  { action: 'Alt+n',          label: '交换下个窗口',         category: 'Emacs' },
  { action: 'Alt+p',          label: '交换上个窗口',         category: 'Emacs' },
  { action: 'Alt+1',          label: '窗口 1',               category: 'Emacs' },
  { action: 'Alt+2',          label: '窗口 2',               category: 'Emacs' },
  { action: 'Alt+3',          label: '窗口 3',               category: 'Emacs' },
  { action: 'Alt+4',          label: '窗口 4',               category: 'Emacs' },
  { action: 'Alt+5',          label: '窗口 5',               category: 'Emacs' },
  { action: 'Alt+6',          label: '窗口 6',               category: 'Emacs' },
  { action: 'Alt+7',          label: '窗口 7',               category: 'Emacs' },
  { action: 'Alt+8',          label: '窗口 8',               category: 'Emacs' },
  { action: 'Alt+9',          label: '窗口 9',               category: 'Emacs' },
  { action: 'Alt+0',          label: '窗口 0/10',            category: 'Emacs' },
  { action: 'Alt+.',          label: '跳转到定义',           category: 'Emacs' },
  { action: 'Alt+,',          label: '查找引用',             category: 'Emacs' },
  { action: 'Ctrl+c,Alt+l',   label: 'org-store-link',       category: 'Emacs' },
  { action: 'Ctrl+c,Alt+a',   label: 'org-agenda',           category: 'Emacs' },
  { action: 'Ctrl+c,Alt+c',   label: 'org-capture',          category: 'Emacs' },
  { action: 'Ctrl+c,Alt+o',   label: 'counsel-locate 查找',  category: 'Emacs' },
  { action: 'Ctrl+c,Alt+i',   label: '复制文件路径',         category: 'Emacs' },
  { action: 'Ctrl+c,Alt+d',   label: '复制目录路径',         category: 'Emacs' },
  { action: 'Ctrl+c,Alt+f',   label: '复制文件路径(详细)',   category: 'Emacs' },
  { action: 'Ctrl+x,Alt+l',   label: '复制当前行',           category: 'Emacs' },
  { action: 'Ctrl+x,Alt+r',   label: '最近文件',             category: 'Emacs' },
  { action: '!emacs-prev-buffer',   label: '上一个缓冲区',      category: 'Emacs' },
  { action: '!emacs-next-buffer',   label: '下一个缓冲区',      category: 'Emacs' },
  { action: '!emacs-restart',       label: '重启 Emacs',        category: 'Emacs' },
  { action: '!emacs-kill',          label: '关闭 Emacs',        category: 'Emacs' },
  { action: '!emacs-split-right',   label: '右分割窗口',        category: 'Emacs' },
  { action: '!emacs-split-below',   label: '下分割窗口',        category: 'Emacs' },
  { action: '!emacs-delete-window', label: '删除窗口',          category: 'Emacs' },
  { action: '!emacs-find-file',     label: '打开文件(find-file)', category: 'Emacs' },
  { action: '!emacs-swiper',        label: 'Swiper 搜索',        category: 'Emacs' },
  { action: '!emacs-treemacs',      label: 'Treemacs 文件树',    category: 'Emacs' },
  // ---- 书签 ----
  { action: '!bm-ubuntu',          label: '📂 /mnt/bigpc/ubuntu/',   category: '书签' },
  { action: '!bm-emacs-config',    label: '📂 Emacs 配置目录',       category: '书签' },
  { action: '!bm-init',            label: '📄 init.el',               category: '书签' },
  { action: '!bm-project',         label: '📂 项目目录',              category: '书签' },
  { action: '!bm-shell-dir',       label: '📂 脚本目录 (shell/)',     category: '书签' },
  // ---- 任务 ----
  { action: '!cl',                 label: '打开 Claude',             category: '任务' },
  { action: '!emacsai',            label: '打开 emacsai.com',        category: '任务' },
  { action: '!hello',              label: '发送通知',                category: '任务' },
  { action: '!nn',                 label: 'Emacs (终端)',            category: '任务' },
  { action: '!open-terminal',      label: '打开终端',                category: '任务' },
  { action: '!screenshot',         label: '截图',                    category: '任务' },
  { action: '!toggle-3d',          label: '3D全屏',                  category: '任务' }
];

// ================================================================
// 3b. VOCABULARY LIBRARY — Philosophers & Concepts
// ================================================================
const VOCAB_PHILOSOPHERS = [
  {
    name: '孔子', era: '春秋', tradition: 'chinese',
    concepts: [
      { concept: '仁', desc: '爱人、克己复礼为仁' },
      { concept: '礼', desc: '社会规范与行为准则' },
      { concept: '中庸', desc: '不偏不倚，无过无不及' },
      { concept: '君子', desc: '理想人格，文质彬彬' },
      { concept: '正名', desc: '名不正则言不顺，言不顺则事不成' },
      { concept: '忠恕', desc: '己欲立而立人，己欲达而达人' },
      { concept: '学而时习', desc: '学习与实践的统一' },
      { concept: '有教无类', desc: '教育无差别，人人可教' },
      { concept: '和为贵', desc: '礼之用，和为贵' },
      { concept: '知天命', desc: '五十而知天命，天人合一' },
    ]
  },
  {
    name: '孟子', era: '战国', tradition: 'chinese',
    concepts: [
      { concept: '性善论', desc: '人性本善，犹水之就下' },
      { concept: '仁政', desc: '以不忍人之心行不忍人之政' },
      { concept: '浩然之气', desc: '至大至刚，配义与道' },
      { concept: '民贵君轻', desc: '民为贵，社稷次之，君为轻' },
      { concept: '四端', desc: '恻隐、羞恶、辞让、是非之心' },
      { concept: '舍生取义', desc: '生亦我所欲，义亦我所欲，二者不可得兼' },
      { concept: '良知良能', desc: '不学而能，不虑而知' },
      { concept: '天爵人爵', desc: '仁义忠信为天爵，公卿大夫为人爵' },
    ]
  },
  {
    name: '荀子', era: '战国', tradition: 'chinese',
    concepts: [
      { concept: '性恶论', desc: '人之性恶，其善者伪也' },
      { concept: '化性起伪', desc: '通过礼义教化改变恶的本性' },
      { concept: '隆礼重法', desc: '礼法并重，以礼为主' },
      { concept: '明分使群', desc: '明确分工使社会有序' },
      { concept: '虚壹而静', desc: '虚心专一而平静，才能认识道' },
      { concept: '天人之分', desc: '天道自然，不与人事相干预' },
      { concept: '积善成德', desc: '积累善行而成道德，神明自得' },
      { concept: '解蔽', desc: '破除认知偏见，全面看问题' },
    ]
  },
  {
    name: '老子', era: '春秋', tradition: 'chinese',
    concepts: [
      { concept: '道', desc: '道可道，非常道；万物之宗' },
      { concept: '无为', desc: '为无为，则无不治' },
      { concept: '自然', desc: '道法自然，顺其本性' },
      { concept: '柔弱胜刚强', desc: '天下莫柔弱于水，而攻坚强者莫之能胜' },
      { concept: '上善若水', desc: '水善利万物而不争，处众人之所恶' },
      { concept: '知足不辱', desc: '知足不辱，知止不殆，可以长久' },
      { concept: '大器晚成', desc: '大器晚成，大音希声，大象无形' },
      { concept: '为道日损', desc: '为学日益，为道日损，损之又损' },
      { concept: '玄同', desc: '挫其锐，解其纷，和其光，同其尘' },
      { concept: '小国寡民', desc: '甘其食，美其服，安其居，乐其俗' },
    ]
  },
  {
    name: '庄子', era: '战国', tradition: 'chinese',
    concepts: [
      { concept: '逍遥游', desc: '乘天地之正，御六气之辩，以游无穷' },
      { concept: '齐物论', desc: '天地与我并生，万物与我为一' },
      { concept: '庖丁解牛', desc: '依乎天理，因其固然，游刃有余' },
      { concept: '心斋坐忘', desc: '虚者心斋也；堕肢体，黜聪明，离形去知' },
      { concept: '无用之用', desc: '人知有用之用，而莫知无用之用也' },
      { concept: '庄周梦蝶', desc: '不知周之梦为蝴蝶与，蝴蝶之梦为周与' },
      { concept: '得鱼忘筌', desc: '得意而忘言，得鱼而忘筌' },
      { concept: '鼓盆而歌', desc: '生死一体，安时处顺' },
      { concept: '天地一指', desc: '以指喻指之非指，不若以非指喻指之非指' },
    ]
  },
  {
    name: '墨子', era: '战国', tradition: 'chinese',
    concepts: [
      { concept: '兼爱', desc: '视人之国若视其国，视人之家若视其家' },
      { concept: '非攻', desc: '反对不义之战，主张和平' },
      { concept: '尚贤', desc: '不别贫富、贵贱、亲疏，唯贤是举' },
      { concept: '节用', desc: '去无用之费，节约资源' },
      { concept: '天志', desc: '天有意志，赏善罚暴' },
      { concept: '明鬼', desc: '鬼神存在，监督人行善去恶' },
      { concept: '非命', desc: '否定宿命论，强调人的努力' },
      { concept: '三表法', desc: '本之者、原之者、用之者——验证真理的三标准' },
    ]
  },
  {
    name: '韩非子', era: '战国', tradition: 'chinese',
    concepts: [
      { concept: '法治', desc: '以法治国，不别亲疏，不殊贵贱，一断于法' },
      { concept: '术', desc: '君主驭下之权术，不可示人' },
      { concept: '势', desc: '君主凭借权力和地位形成的威势' },
      { concept: '法不阿贵', desc: '法律不偏袒权贵，绳不挠曲' },
      { concept: '循名责实', desc: '根据名分来考核实际业绩' },
      { concept: '矛盾之说', desc: '以子之矛陷子之盾——逻辑悖论' },
      { concept: '不法常可', desc: '不期修古，不法常可，论世之事，因为之备' },
    ]
  },
  {
    name: '王阳明', era: '明', tradition: 'chinese',
    concepts: [
      { concept: '知行合一', desc: '知是行之始，行是知之成' },
      { concept: '致良知', desc: '致吾心之良知于事事物物' },
      { concept: '心即理', desc: '心外无理，心外无物' },
      { concept: '事上磨练', desc: '人须在事上磨，方立得住' },
      { concept: '万物一体', desc: '天地万物本吾一体' },
      { concept: '无善无恶', desc: '无善无恶心之体，有善有恶意之动' },
      { concept: '岩中花树', desc: '你未看此花时，此花与汝心同归于寂' },
      { concept: '破山中贼易', desc: '破山中贼易，破心中贼难' },
    ]
  },
  {
    name: '朱熹', era: '南宋', tradition: 'chinese',
    concepts: [
      { concept: '格物致知', desc: '即物而穷其理，以求致知' },
      { concept: '理气论', desc: '理在先，气在后；理为形而上，气为形而下' },
      { concept: '存天理灭人欲', desc: '明天理，灭人欲，以复其本然之善' },
      { concept: '心统性情', desc: '心统摄性与情，性是体，情是用' },
      { concept: '理一分殊', desc: '一理散为万殊，万殊复归于一理' },
      { concept: '居敬穷理', desc: '持敬以养心，穷理以致知' },
      { concept: '即物穷理', desc: '从具体事物探究天理' },
    ]
  },
  {
    name: '慧能', era: '唐', tradition: 'chinese',
    concepts: [
      { concept: '顿悟', desc: '一悟即至佛地，不假渐修' },
      { concept: '本来面目', desc: '不思善不思恶，哪个是明上座本来面目' },
      { concept: '无念', desc: '于念而无念，不染着于外境' },
      { concept: '菩提本无树', desc: '本来无一物，何处惹尘埃' },
      { concept: '风动幡动', desc: '不是风动，不是幡动，仁者心动' },
      { concept: '定慧一体', desc: '定是慧体，慧是定用，即慧之时定在慧' },
      { concept: '无相无住', desc: '外离相为禅，内不乱为定' },
    ]
  },
  {
    name: '孙子', era: '春秋', tradition: 'chinese',
    concepts: [
      { concept: '知己知彼', desc: '知彼知己，百战不殆' },
      { concept: '不战屈人', desc: '不战而屈人之兵，善之善者也' },
      { concept: '上兵伐谋', desc: '上兵伐谋，其次伐交，其次伐兵，其下攻城' },
      { concept: '避实击虚', desc: '兵之形，避实而击虚' },
      { concept: '奇正相生', desc: '以正合，以奇胜；奇正之变不可胜穷' },
      { concept: '致人非致于人', desc: '善战者致人而不致于人' },
      { concept: '兵者诡道', desc: '兵者诡道也，故能而示之不能' },
      { concept: '以逸待劳', desc: '以近待远，以逸待劳，以饱待饥' },
    ]
  },
  {
    name: '柏拉图', era: '古希腊', tradition: 'western',
    concepts: [
      { concept: '理型论', desc: '可感世界的背后存在永恒不变的理型' },
      { concept: '洞穴寓言', desc: '人类如同洞穴中的囚徒，只看到墙上的影子' },
      { concept: '灵魂三分', desc: '灵魂分为理性、激情和欲望三部分' },
      { concept: '哲学王', desc: '除非哲学家成为王，否则城邦无法摆脱邪恶' },
      { concept: '回忆说', desc: '知识即回忆，灵魂在投生前已认识理型' },
      { concept: '善的理型', desc: '善是最高的理型，是所有理型存在和认知的原因' },
      { concept: '线喻', desc: '认知分为意见和知识两个领域四个层次' },
      { concept: '日喻', desc: '善在可知世界中的地位如同太阳在可感世界中的地位' },
      { concept: '迷狂说', desc: '诗人的创作来自神灵附体的迷狂' },
    ]
  },
  {
    name: '亚里士多德', era: '古希腊', tradition: 'western',
    concepts: [
      { concept: '四因说', desc: '质料因、形式因、动力因、目的因' },
      { concept: '中庸之道', desc: '德性是两种恶之间的中道' },
      { concept: '潜能与现实', desc: '事物由潜能向现实的转化过程' },
      { concept: '实体', desc: '既不述说主体也不在主体中的东西' },
      { concept: '幸福论', desc: '幸福是灵魂合乎德性的现实活动' },
      { concept: '实践智慧', desc: '在具体情境中做出正确判断的能力' },
      { concept: '净化说', desc: '悲剧通过怜悯和恐惧实现情感的净化' },
      { concept: '第一推动者', desc: '不动之推动者，纯形式，纯现实' },
      { concept: '范畴', desc: '存在的十种基本方式：实体、数量、性质等' },
    ]
  },
  {
    name: '笛卡尔', era: '17世纪', tradition: 'western',
    concepts: [
      { concept: '我思故我在', desc: 'Cogito ergo sum——唯一不可怀疑的确定性' },
      { concept: '身心二元论', desc: '思维实体与广延实体的严格区分' },
      { concept: '方法论怀疑', desc: '怀疑一切可以怀疑的，直到找到不可怀疑的基础' },
      { concept: '天赋观念', desc: '上帝、数学真理等与生俱来的观念' },
      { concept: '广延与思维', desc: '物质的本性是广延，心灵的本性是思维' },
      { concept: '普遍数学', desc: '用数学方法统一一切科学' },
      { concept: '松果腺', desc: '心身交互的神秘交汇点' },
    ]
  },
  {
    name: '康德', era: '18世纪', tradition: 'western',
    concepts: [
      { concept: '物自体', desc: '事物本身不可知，只能认识现象' },
      { concept: '绝对命令', desc: '只按你同时愿意它成为普遍法则的准则行动' },
      { concept: '先验', desc: '先于经验而使经验得以可能的条件' },
      { concept: '二律背反', desc: '理性在超越经验范围时必然陷入矛盾' },
      { concept: '哥白尼式革命', desc: '不是知识符合对象，而是对象符合知识' },
      { concept: '理性界限', desc: '为理性划界，给信仰留出地盘' },
      { concept: '星空与道德', desc: '头顶的星空和心中的道德律' },
      { concept: '目的王国', desc: '每个理性存在者都是目的王国的立法成员' },
      { concept: '审美无利害', desc: '审美判断不涉及利害关系' },
    ]
  },
  {
    name: '尼采', era: '19世纪', tradition: 'western',
    concepts: [
      { concept: '超人', desc: '超越传统道德，创造自身价值的人' },
      { concept: '权力意志', desc: '一切存在的根本驱动力' },
      { concept: '永恒轮回', desc: '一切将无限次重复——最难承受的思想' },
      { concept: '上帝已死', desc: '传统形而上学价值体系的崩塌' },
      { concept: '主人道德', desc: '强者自主创造价值，弱者怨恨式道德' },
      { concept: '末人', desc: '满足于平庸舒适、不再创造的人' },
      { concept: '日神与酒神', desc: '阿波罗的理性秩序 vs 狄奥尼索斯的激情沉醉' },
      { concept: '视角主义', desc: '没有事实，只有解释' },
      { concept: '查拉图斯特拉', desc: '走下山顶向世人宣告超人理想的先知' },
    ]
  },
  {
    name: '海德格尔', era: '20世纪', tradition: 'western',
    concepts: [
      { concept: '此在', desc: 'Dasein——人的特殊存在方式，能追问存在意义' },
      { concept: '被抛', desc: '人发现自己已在世界中，无法选择' },
      { concept: '向死而生', desc: '面对死亡的本真存在' },
      { concept: '上手状态', desc: '工具在使用中不被注意地存在' },
      { concept: '闲谈', desc: 'das Gerede——非本真的日常交流' },
      { concept: '畏', desc: 'Angst——不是怕具体事物，而是对虚无的恐惧' },
      { concept: '诗意栖居', desc: '人诗意地栖居在这片大地上' },
      { concept: '澄明', desc: 'Lichtung——存在的敞开与显现' },
      { concept: '本真非本真', desc: 'Eigentlichkeit vs Uneigentlichkeit' },
    ]
  },
  {
    name: '维特根斯坦', era: '20世纪', tradition: 'western',
    concepts: [
      { concept: '语言游戏', desc: '语言的意义在于其在生活实践中的使用' },
      { concept: '家族相似', desc: '概念之间没有共同本质，只有重叠相似' },
      { concept: '不可言说', desc: '对不可说的东西必须保持沉默' },
      { concept: '私人语言论证', desc: '不可能存在只有说话者自己能理解的语言' },
      { concept: '遵守规则', desc: '遵守规则是一种实践，不是一种解释' },
      { concept: '生活形式', desc: '语言的基础是共同的生活实践形式' },
      { concept: '意义即用法', desc: '一个词的意义就是它在语言中的用法' },
      { concept: '梯子隐喻', desc: '我的命题是梯子，理解了之后就要扔掉' },
    ]
  },
  {
    name: '萨特', era: '20世纪', tradition: 'western',
    concepts: [
      { concept: '存在先于本质', desc: '人首先存在，然后通过选择定义自己' },
      { concept: '他者即地狱', desc: '他人的注视将我们客体化' },
      { concept: '自欺', desc: 'mauvaise foi——对自己撒谎以逃避自由' },
      { concept: '绝对自由', desc: '人被判定为自由，无法逃脱' },
      { concept: '被注视', desc: '在他人的目光下我们成为客体' },
      { concept: '介入', desc: '作家必须对社会政治问题表态' },
      { concept: '匮乏', desc: '物质稀缺是人类冲突的根源' },
    ]
  },
  {
    name: '福柯', era: '20世纪', tradition: 'western',
    concepts: [
      { concept: '权力/知识', desc: '权力和知识互为条件，互相生产' },
      { concept: '规训', desc: '通过空间、时间、监视等手段塑造身体' },
      { concept: '全景监狱', desc: '少数人监视多数人的现代权力模型' },
      { concept: '知识考古学', desc: '挖掘知识的历史前提和构成规则' },
      { concept: '人之死', desc: '作为知识主体和客体的"人"是近期的发明，也将消逝' },
      { concept: '自我技术', desc: '个体通过自身手段改造自我' },
      { concept: '生命权力', desc: 'biopouvoir——对人口生命的治理技术' },
      { concept: '异托邦', desc: '真实存在的反场所，同时反映和颠覆其他空间' },
    ]
  },
];
// ---- 路径库 (可在策略模式下绑定到槽位, 自动识别为文件路径) ----
const VOCAB_PATHS = [
  { path: "CLAUDE.md", desc: "项目灵魂文件" },
  { path: "config.json", desc: "手势绑定配置" },
  { path: "binder.html", desc: "主页面" },
  { path: "server.js", desc: "HTTP+WebSocket 服务器" },
  { path: "gani3-ble.js", desc: "BLE 监听守护进程" },
  { path: "shell/", desc: "脚本目录" },
  { path: "lib/", desc: "共享模块目录" },
  { path: "loop-single-key.sh", desc: "单键模式工程脚本" },
  { path: "loop-ui-upgrade.sh", desc: "UI升级工程脚本" },
  { path: "README.md", desc: "项目说明" },
];

// ---- AI技巧 (可在策略模式下绑定到槽位) ----
const VOCAB_AI_TIPS = [
  { tip: "总结这段代码的功能和潜在问题", desc: "代码审查" },
  { tip: "用简单的语言解释这个概念", desc: "概念解释" },
  { tip: "列出三种不同的解决方案并比较优劣", desc: "方案对比" },
  { tip: "优化这段代码的性能", desc: "性能优化" },
  { tip: "为这个功能编写单元测试", desc: "编写测试" },
  { tip: "将这个代码翻译成Python", desc: "代码翻译" },
  { tip: "用markdown表格对比这些选项", desc: "表格对比" },
  { tip: "写一封简洁专业的邮件", desc: "撰写邮件" },
  { tip: "列出这个决定的风险和收益", desc: "决策分析" },
  { tip: "给我一个循序渐进的学习计划", desc: "学习计划" },
  { tip: "用五句话向初学者解释", desc: "简化解释" },
  { tip: "检查这段代码的安全漏洞", desc: "安全审计" },
];


// ---- 交互模式词库 (交互时常用词/连接词/功能词/名词/路径) ----
const INTERACT_WORDS = [
  // Actions (动作)
  { word: "explain", category: "Action" },
  { word: "refactor", category: "Action" },
  { word: "optimize", category: "Action" },
  { word: "fix", category: "Action" },
  { word: "test", category: "Action" },
  { word: "debug", category: "Action" },
  { word: "review", category: "Action" },
  { word: "document", category: "Action" },
  { word: "implement", category: "Action" },
  { word: "refactor", category: "Action" },
  // Context (上下文)
  { word: "in context of", category: "Context" },
  { word: "related to", category: "Context" },
  { word: "in this project", category: "Context" },
  { word: "in this file", category: "Context" },
  { word: "across the codebase", category: "Context" },
  // Constraints (约束)
  { word: "keep it simple", category: "Constraint" },
  { word: "no breaking changes", category: "Constraint" },
  { word: "follow existing style", category: "Constraint" },
  { word: "minimal changes", category: "Constraint" },
  { word: "don't add dependencies", category: "Constraint" },
  { word: "production ready", category: "Constraint" },
  // Output (输出格式)
  { word: "show code", category: "Output" },
  { word: "show diff", category: "Output" },
  { word: "explain briefly", category: "Output" },
  { word: "step by step", category: "Output" },
  { word: "with examples", category: "Output" },
  { word: "in markdown", category: "Output" },
  // Entities (实体)
  { word: "config", category: "Entity" },
  { word: "server", category: "Entity" },
  { word: "binder", category: "Entity" },
  { word: "gesture", category: "Entity" },
  { word: "binding", category: "Entity" },
  { word: "slot", category: "Entity" },
  { word: "mode", category: "Entity" },
  // Paths (绝对路径)
  { word: "~/gan-cube-keymapper/CLAUDE.md", category: "Path" },
  { word: "~/gan-cube-keymapper/config.json", category: "Path" },
  { word: "~/gan-cube-keymapper/binder.html", category: "Path" },
  { word: "~/gan-cube-keymapper/server.js", category: "Path" },
  { word: "~/gan-cube-keymapper/gani3-ble.js", category: "Path" },
  { word: "~/gan-cube-keymapper/shell/", category: "Path" },
  { word: "~/gan-cube-keymapper/lib/", category: "Path" },
  { word: "~/gan-cube-keymapper/memory/", category: "Path" },
  { word: "~/gan-cube-keymapper/scripts/", category: "Path" },
];




// Category order for pills
const CATEGORIES = ['全部', '导航', '编辑', '系统', '按键', '组合键', 'Git', '网址', '和弦', 'Emacs', '书签', '任务'];
