---
title: "从原剧改编短剧设定并写分集剧本（Word）"
description: "先把原剧改为新的短剧设定，确认后继续写完分集剧本"
sidebar: false
aside: false
comments: false
group: "writing"
order: 54
aliases: ["短剧洗稿 Skill"]
---

# 从原剧改编短剧设定并写分集剧本（Word）

[返回 AI 资源库](/ai/)

先把原剧改为新的短剧设定，确认后继续写完分集剧本。

## 使用前

- **准备材料**　原剧视频、可读链接、剧本或分集文字稿。已有定稿设定时可直接进入剧本阶段。
- **预期交付**　设定 Word 和后续剧本 Word，附脚本校验结果。通常分阶段确认。

## 完整提示词

````text:no-line-numbers
```yaml
---
name: short-drama-remake
description: 把用户给的任意短剧（视频、链接、剧本或文字稿）洗稿改编成内核相同、表面全新的新剧：先出短剧设定等用户确认，按意见修改或重写，定稿后再写剧本正文。触发：短剧洗稿、仿写爆款、换皮改编、照着某部剧写新剧。
---
```

### 短剧洗稿改编

把用户指定的一部短剧，改编成内核、节奏、结构不变，但人物、地点、行业、道具、事件全部换新的一部新剧。

#### 总流程：两道关

1. **阶段一：出短剧设定** → 交付 Word → **停下，等用户确认**
2. 用户不满意 → 按意见修改，或整体重写 → 再交付 → 再等确认（可以来回多轮）
3. 用户明确说"确定""定稿""可以，开始写剧本"之类 → **阶段二：写剧本正文** → 交付 Word
4. 剧本交付后，按用户意见改指定的集

铁律：用户没有明确确认设定之前，一个字的剧本正文都不写。用户只是提问或讨论，不算确认。

**其他入口**：
- 用户一开始就说"不用确认，直接出剧本"：阶段一做完不停，直接进入阶段二，设定和剧本一起交付。
- 用户直接给了已经定稿的设定（Word 或文字）：跳过阶段一，从阶段二开始。Word 先用 `python3 xg.py txt 设定.docx 设定.txt` 转成文字。
- 新对话里继续改设定或剧本：同样先把用户发来的 Word 转成 txt，再按对应阶段的规则修改。

#### 工具准备

第一次用时，把文末「附：工具脚本」原样写成工作目录里的 `xg.py`，然后装依赖：

```
pip install python-docx --break-system-packages
pip install rapidocr_onnxruntime --break-system-packages   # 只有要从视频里识别硬字幕时才装
```

ffmpeg 不在时：`pip install imageio-ffmpeg --break-system-packages`，再用 `python3 -c "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"` 找到可执行文件，链接成 ffmpeg 放进 PATH。

所有字数一律以脚本统计为准，不凭感觉估算。脚本近似 Word／WPS 的"字数"：每个中文字和全角标点算 1，每串英文或数字算 1。

#### 第0步：收素材、定参数

**项目参数**（用户给了就用用户的，没给就用默认值，在交付时的回复里说明用了哪些默认值，不为此单独提问）：


| 参数 | 默认值 |
|---|---|
| 新剧集数 | 60集 |
| 单集剧情时长 | 1分钟 |
| 单集剧本字数 | 770–850字 |
| 剧本格式 | 见阶段二的默认格式 |


**原剧素材**：
- 必须看完原剧全部集数再动笔，不能只看前几集就推断后面的剧情。
- 素材在用户电脑上的，先取过来再读。
- 剧本或分集文字稿：最省事、最准，优先用。
- 视频文件（单个或一个文件夹，文件名里要能看出集号，如"第12集""EP12"）：
  1. `python3 xg.py probe 第1集.mp4 临时`，查看生成的 probe.jpg，红线把画面高度分成 10 份，看字幕落在第几份到第几份，换算成 `--top`／`--bottom`（比如落在第 7–9 份就是 0.6 和 0.9）。
  2. `python3 xg.py subs 视频文件夹 原剧文字稿 --top 0.6 --bottom 0.9`：有内嵌字幕轨就直接导出，没有就逐秒识别硬字幕，台标、水印这类常驻文字会自动去掉。每集得到一个带时间的台词文件。
  3. `python3 xg.py sheet 视频文件夹 原剧画面`：每集生成一张 9 格画面拼图，看人物外形、场景、道具和关键动作。
  4. 台词＋画面一起看，逐集写进「原剧拆解.md」的逐集摘要（每集 2–3 句：发生了什么、这一集起什么作用）。
  5. 没有字幕、也识别不出来时，可以试语音转写：`pip install faster-whisper --break-system-packages`，用 `WhisperModel('small', compute_type='int8')` 的 `transcribe(视频, language='zh')` 转文字；模型下载不了就停下，请用户提供文字稿。
- 视频链接：打不开、或者没法逐集看时，直接告诉用户，不得假装看过。
- 有集数缺失、读不出来或内容不清的，先列出来，只根据实际看到的内容拆解。不得凭剧名或常见套路脑补原剧情节。
- 只有原剧素材完全没有时才停下来问；素材齐全就一口气做完阶段一，中途不停下来确认。

#### 阶段一：短剧设定

##### 第一步：拆解原剧（内部底稿，不交付）

逐集看完后，写「原剧拆解.md」，梳理：
1. 风格基调：题材赛道（如年代、家庭、逆袭致富、都市、古装等）、目标观众、情绪配比（爽／虐／暖／笑）、整体调性、叙事形式（有没有旁白或内心独白，单线还是多线，顺叙还是插叙）。
2. 叙事节奏：开局多快进入冲突，每集的爽点和反转数量，每集结尾钩子的类型，付费卡点位置，全剧情绪起伏曲线。
3. 人物功能：每个角色承担什么功能（主角、对手、助力、搅局者、情感牵绊等），以及人物关系网。
4. 因果主线：核心矛盾、主角目标、主角的升级路径（从起点到翻身经过哪几级台阶）、每一次局势翻转的起因和结果。
5. 核心道具或资源（主角赖以为生、撑起故事的那样东西）的戏剧作用：开头是什么状态，有没有人看不起它或想抢它，怎样一步步升级，承载了什么情感，最后起了什么作用。
6. 关键节点表：开局钩子、第一次打脸、首个付费卡点、中段大反转、最低谷、终极对决、结局，分别在原剧第几集。
7. 逐集摘要，以及原剧的一句话故事、故事梗概、人物小传、分集大纲。

每一条结论都要能落到原剧具体某一集的具体情节上。

另外整理两个文件，供后面查重：
- 「原剧词表.txt」：一行一个词，写原剧的剧名、全部人名和外号、地名、店名、机构名、标志性道具名、标志性口头禅。
- 「原剧文字稿.txt」：原剧全部台词合在一个文件里（视频来的，就把 subs 导出的各集文件合并）。

##### 第二步：改编方案

1. **保留层（不得改动）**：故事内核与主题、题材赛道与目标观众、人物关系结构与人物功能、动机链与因果逻辑、主角升级路径的层级、冲突升级的层次、反转与爽点的分布、情绪曲线、结局走向、风格基调。
2. **替换层（必须全部更换）**：
   - 全部人名、地名、机构名、店名；
   - 地域背景必须换；时代可以微调，但要和题材赛道相符；
   - 主角赖以为生的行业、核心道具或资源、主要场景空间；
   - 每个具体事件的呈现方式、标志性场面、关键道具、逆袭手段；
   - 全部台词，不得沿用或化用原剧台词。
3. **功能等价重建**：不是逐个替换名词。先把原剧每个关键事件归纳成一句"戏剧功能"（如"主角被当众羞辱→亮出底牌反杀"），再按新元素自己的逻辑，重新设计一个能完成同样功能的新事件。
4. **新元素的硬要求**：
   - 新的核心道具或资源要具备原来那样东西的全部戏剧作用（见第一步第5条）；
   - 新行业要能自然长出同类冲突，从起步到做大有清晰的升级台阶，撑得起全部集数；
   - 新行业的运作方式、收入来源、季节和地域特点符合现实常识，不为制造剧情编造行规。
5. **整体性与爆款质感**：替换后的人物、行业、场景、道具组成一个自洽的新世界，读起来是独立原创的新剧。熟悉原剧的观众从表面认不出来，但能感到同样的爽感和情绪节奏。开局抓人、爽点密集、钩子有力，每一项都不能弱于原剧。
6. **命名规范**：
   - 人名符合角色的年龄、年代、出身、地域、阶层和性格，有辨识度和原创性；
   - 一家人的姓氏关系合理，长辈和小辈的名字有年代差别；称谓（爹／爸／阿爸、娘／妈／阿妈等）符合新地域的说话习惯，全剧统一；
   - 避开短剧和网文高频名（如林晚、苏晚、苏念、沈清、顾北辰、陆景深、傅寒川、江辰、叶凡），不与知名影视角色、真实公众人物重名，不能有读起来别扭或不雅的谐音；
   - 主要角色之间的姓名首字和读音不要相近；
   - 地名全部虚构，不用真实地名、机构名、品牌名。
7. **新剧名**：有爆款传播感，不能一眼看出是原剧改名。另想 2 个备选剧名。

##### 第三步：集数与节奏换算

1. 原剧每个关键节点按比例放到新剧对应位置：新剧集数 ≈ 该节点在原剧的集数 ÷ 原剧总集数 × 新剧集数。开局钩子和第一个爽点不得因换算而往后拖。
2. 原剧集数比新剧少时，用新元素补充同功能的事件来扩展，不注水，不重复同一种冲突；原剧集数比新剧多时，合并同功能的事件，不得删掉关键转折。
3. 每集容量：1个核心事件＋1个结尾钩子，2–3个场景（单集时长超过2分钟时可到5个场景），与单集时长和剧本字数相符。
4. 结尾钩子在新危机、新秘密、身份揭露、反转预告、两难选择之间轮换，不连续三集用同一种。
5. 列一张内部「功能映射表.md」：原剧集数｜该集戏剧功能｜新剧集数｜新事件。分集大纲照这张表写。

##### 第四步：写设定

内部写作顺序：人物小传 → 分集大纲 → 故事梗概 → 一句话故事 → 剧名。梗概和一句话故事都从大纲里提炼，保证三者事实一致。

写成纯文本「设定.txt」，严格按下面的结构（脚本按这个结构解析）：

```
《新剧名》
一、一句话故事
（一句话）
二、故事梗概
（一整段）
三、人物小传
姓名（年龄）｜身份
（正文一段）
姓名（年龄）｜身份
（正文一段）
四、分集大纲
第1集：小标题
开头：……
中间：……
结尾：……
第2集：小标题
……
```

各部分要求：
1. **剧名**：放第一行，带书名号。
2. **一句话故事**：70字以内（含标点），交代主角、处境、目标、核心冲突和看点。
3. **故事梗概**：一整段话，不分段。按时间线从开头讲到结局，把具体情节有逻辑地讲清楚，前因后果紧密衔接，每个关键转折都写到，并且能和分集大纲对上。以情节和画面为主，少用台词（全段直接引用的台词不超过3句），不写主题升华和评论。2000–3000字。
4. **人物小传**：主要角色和有持续戏份的配角（建议6–10人）。每人先写一行"姓名（年龄）｜身份"，再写150–200字正文（不含这一行），包括固定外形（发型、服装、标志性特征，便于AI视频保持人物一致）、性格、核心动机、与其他人物的关系、人物弧光。一次性出场的路人不写。
5. **分集大纲**：从第1集写到最后一集。每集"第X集：小标题"，下分开头、中间、结尾三段：开头接住上集钩子（第1集开头直接抛出强冲突）；中间写本集核心事件、冲突升级、爽点或反转；结尾写能直接拍成画面的悬念、反转或冲突预告。每集正文100–150字（不含集标题和"开头：""中间：""结尾："标签），按段落写，有画面感，不拆成镜头。

**语言**：平实、具体、有画面。少用"仿佛、似乎、瞬间、顿时、缓缓、不禁、心中一震、眼神闪过一丝"这类高频词，不用排比和对仗式总结，不堆比喻。

##### 第五步：自检（全部通过才能交付）

先跑脚本，三项都输出"全部通过"才算过：
- `python3 xg.py setting 设定.txt --eps 新剧集数`：结构、字数、集数、高频名
- `python3 xg.py ban 设定.txt 原剧词表.txt`：不能出现原剧的名字和标志性词
- `python3 xg.py overlap 原剧文字稿.txt 设定.txt --n 8`：不能有和原剧连续 8 字以上相同的句子（报出来的如果只是"你到底想干什么"这类大白话，人工判断后可以保留）

再逐项人工核对：
1. 素材：已看完原剧全部集数，没有凭空编造原剧内容。
2. 替换彻底：不出现原剧的标志性场面；替换后的元素彼此自洽。
3. 内核保留：人物功能、因果链、升级路径、反转和爽点的位置，与原剧按换算后的位置一一对应，情绪曲线一致。
4. 逻辑：因果完整，不靠巧合解围，没有突兀转折，行业常识站得住。
5. 人物：动机清楚，言行符合人设，没有脸谱化的工具人，反派有自己的立场。
6. 节奏：第1集开局即冲突；每集都有信息增量，至少1个爽点或反转；每集结尾都有钩子，并在下集开头接住；钩子类型有变化，不能集集都是"有人闯进来""电话响了""人物大惊失色"。
7. 一致性：梗概、人物小传、分集大纲之间的人名、称谓、年龄、关系、时间线、道具状态完全一致。
8. 合规：无真实人名、地名、机构名和品牌；无血腥、低俗和违规内容；涉及未成年人的情节导向正面；三观正向。

任何一项不通过，先修改再复查。

##### 第六步：交付设定，等确认

1. `python3 xg.py docx 设定.txt "《新剧名》短剧设定.docx"`，排版朴素，用 SendUserFile 发给用户。修改后的版本文件名加 v2、v3。
2. 文档里只放新剧设定，不附原剧拆解、映射表和词表。
3. 回复保持简短，只说：
   - 原剧共几集，是否全部看完（有缺集就列出）；
   - 用了哪些默认参数（如果有）；
   - 3–5行改编要点，方便用户快速判断，写成"原：A → 新：B"的样子（行业、核心道具、地域、主角处境）；
   - 2 个备选剧名；
   - 请用户确认：满意就回复"确定"开始写剧本；不满意直接说哪里要改，或说"重写"。可以用选项提问（确定，开始写剧本／要修改／整体重写）。
4. 原剧素材本身如有无法解决的矛盾，在回复里简要列出。

#### 修改与重写（循环到用户确认为止）

**局部修改**（用户指出具体问题）：
- 只改用户要求改的部分，其余已认可的内容保持不变；
- 一处改动牵连别处的（如改了人物关系、某个事件、某个名字），同步修订梗概、小传、大纲和映射表里所有受影响的地方；
- 用户的要求如果会破坏内核或逻辑（比如删掉一个关键转折），照做，同时用一句话指出影响并给出补救办法；
- 重新跑第五步的自检，交付完整的新版本文档，回复里用3–5行说明改了哪里，再请用户确认。

**整体重写**（用户说重写、全不满意）：
- 保留原剧拆解和项目参数，重新做改编方案；
- 新方案的行业、核心道具、地域、人名都要和被否掉的方案不同，用户点名要保留的除外；
- 用户说了不满意的原因，新方案要针对这个原因；
- 重新走第四到第六步。

用户确认后，把当时的「设定.txt」另存为「设定_定稿.txt」，阶段二只认这一份。

#### 阶段二：剧本正文（只在用户确认设定之后）

**依据**：定稿设定是最高依据，剧情走向不得偏离分集大纲。原剧拆解只作节奏参考，不得使用原剧台词和标志性场面。设定没写到的细节可以合理补充，但不得与设定冲突。如果是新对话、拿不到原剧拆解，就完全按定稿设定写。

用户要求先看样集的，先写第1–3集交付，等用户认可文风再写后面。

##### 默认格式（用户指定了别的格式就按用户的）

下面例子里的人名和情节只演示格式，不得用进新剧。

```
《剧名》短剧剧本（1-60集）

第1集
1-1 夜/外 盘山公路
△ 赵满仓蹲在货车车头前，扳手卡在螺丝上拧不动。
赵有德：（拍车门）满仓，你这车挡着全村人的道了！
△ 赵满仓直起身，手背抹掉脸上的机油。
（音效：后面几辆车一齐按喇叭）
1-2 夜/内 货车驾驶室
……
（本集完）

第2集
2-1 ……
```

- 每集"第X集"独占一行开头，"（本集完）"独占一行结尾。
- 场次行："集号-场号 时间/内外 地点"。时间只用日、夜、晨、黄昏；内外只用内、外。
- △行：以"△"开头，一句一镜，每条只写一个镜头能拍到的画面，40字以内，写清楚"谁在做什么"。
- 台词："角色名：（可见状态提示，可省略）台词"。提示只写看得见的状态，不写心理概念。
- 内心话：不在△行写心理活动；确需内心交代时用"OS（角色名）：……"，每集不超过2处，每处不超过20字。
- 音效：单独一行"（音效：……）"。
- 人物首次出场的△行带上小传里的固定外形，之后保持一致。
- 每集2–3场（单集时长超过2分钟时可到5场）。

##### 字数

单集字数严格按项目参数（默认770–850字），用脚本统计：场次行、△行、台词、OS、音效都算，"第X集"标题行和"（本集完）"不算。

1分钟一集写到800字左右，密度很高：靠细化动作和对白交锋把字数写足，不靠往一集里多塞事件。一集只装大纲里写的那些事。

##### 内容与节奏

- 严格按定稿大纲每集的开头、中间、结尾写。
- 第1集开场100字内出现强冲突、异常事件或悬念；之后每集开头1–2句接住上集钩子，马上进入新事件。
- 每集至少1个明确爽点或反转，而且有前因或伏笔支撑。
- 每集最后一句是能拍成画面的悬念、反转或冲突预告，下集开头必须接住。
- 台词口语化、短句（单句尽量不超过25字）、像真人说话，符合人物身份、年龄、性格和地域称谓；禁说教腔、禁朗诵腔、禁解释剧情；同一种句式一集内不连用3次以上。
- 时间、地点、道具、伤势、服装、人物位置前后连贯。

##### △行画面禁令（适配AI视频生成）

1. 禁比喻：像……一样、如、宛如、犹如、……似的。
2. 禁修饰渲染：只起文学作用、不直接呈现画面的形容和比拟一律不用。
3. 禁抽象不可视：心理状态、情绪概念、气味、味道、冷热体感，以及仿佛、似乎、好像、显然、看得出这类猜测词。情绪一律外化成看得见的动作或现象（发抖、冒汗、攥拳、呵气成雾）。
4. 声音不冒充画面：声音要么转成看得见的现象，要么另起一行写音效。
5. 度量单位用公制（米、厘米、公里、公斤），不用丈、尺、寸。台词里人物口语不受限。

对照：
- "像蛇一样缠住了他" → "△ 他从身后扑上去，双臂箍住对方的腰往后拖。"
- "哭声阵阵" → "△ 婴儿张着嘴大哭，手脚乱蹬。"
- "目光悲悯" → "△ 他垂下眼，眉心皱起，抬手拍了拍对方的肩。"

**高频词**（全剧每个词不超过3次，△行禁用）：仿佛、似乎、宛如、如同、缓缓、轻轻、深深、不禁、瞬间、一时间、顿时、心中一震、心头一紧、涌上心头、内心深处、闪过一丝、嘴角勾起、嘴角微微上扬、呢喃、喃喃自语、目光交汇、不约而同、意味深长。

##### 合规

不出现真实人名、地名、机构名和品牌；无血腥暴力细节、色情低俗、赌博毒品、详细作案手法；涉及未成年人的情节没有不良导向；玄幻灵异设定不渲染迷信；台词无违禁词和广告词；三观正向，主要人物结局积极。

##### 写作方法

1. 每批写10集，存成「剧本_01-10.txt」这样的文件。在任务清单里按批次列出进度。
2. 每批开写前，重读：设定_定稿.txt 里对应集数的大纲、人物小传、上一批最后2集、「连续性记录.md」（人物位置、道具状态、伤势、服装、已埋伏笔、已揭晓信息、称谓）。
3. 每批写完跑 `python3 xg.py script 剧本_01-10.txt --min 下限 --max 上限`（用户换了格式就加 `--free-format`），所有"未通过"项改完再写下一批；"提示"项逐条看，确实有问题的也改。然后更新连续性记录。
4. 全部写完，合并成「剧本全集.txt」（首行是"《剧名》短剧剧本（1-N集）"），再跑一遍 script（全剧高频词次数要在合并后才查得准），并跑：
   - `python3 xg.py ban 剧本全集.txt 原剧词表.txt`
   - `python3 xg.py overlap 原剧文字稿.txt 剧本全集.txt --n 8`
5. AI率：能用朱雀检测就检测（用户知识库里的 zhuque-aigc-detect，脚本在 scripts/zhuque.py，需要用户的 API Key），目标AI率不超过10%。只送检剧本正文，不送剧名行，剧名行这类格式内容常被误判。命中的对白、动作段落要换句式、加具体细节重写，不要只换同义词；场次行这类格式命中属于误判，不用改。检测不了就在回复里说明"未做AI率检测"。
6. 最终人工自查：开头钩子、结尾钩子是否接住、每集爽点或反转、逻辑与道具连贯、人物称谓和人设统一、无重复语句和重复情节、伏笔按设定回收、台词口语化、合规。有问题先改，再交付。

##### 交付剧本

`python3 xg.py docx 剧本全集.txt "《剧名》短剧剧本（1-N集）.docx"`，用 SendUserFile 发给用户。回复只说：全剧几集、单集字数的实际范围（脚本最后一行会给出）、AI率结果或未检测、和设定有出入的地方（如果有）。

##### 剧本修改

- 只改用户指出的集或问题，其余不动；
- 检查改动会不会影响后面的集（钩子衔接、道具、伏笔、人物关系），受影响的一并修改；
- 用户的新要求和定稿设定冲突时，以用户新要求为准，同步更新设定_定稿.txt，并在回复里说明设定哪里跟着变了；
- 改完重跑 script、ban、overlap，交付完整的新版本文档（文件名加 v2、v3）。

#### 通用规则

- 所有交付文件都用 SendUserFile 发在对话里；不要存进用户的知识库或其他文件夹，除非用户明确要求。
- 如果连接了用户的「AI导演知识库」文件夹，写作时可以查阅里面的对话台词库、叙事结构库、微表情库、身体语言库等。用到了就在回复里标注〔知识库·文件名·条目〕，不写进交付文档。
- 回复简短，不复述文档内容，不汇报中间步骤。

#### 附：工具脚本

用法：
- `python3 xg.py probe 视频 输出目录`：截一帧带网格的画面，判断字幕位置
- `python3 xg.py subs 视频或文件夹 输出目录 [--top 0.62 --bottom 0.92 --fps 1]`：导出内嵌字幕，或识别硬字幕
- `python3 xg.py sheet 视频或文件夹 输出目录 [--frames 9]`：每集一张画面拼图
- `python3 xg.py setting 设定.txt --eps 60`：检查设定的结构、各部分字数、高频名
- `python3 xg.py script 剧本.txt --min 770 --max 850 [--free-format]`：检查每集字数、格式、△行禁用词、OS数量、台词长度、全剧高频词
- `python3 xg.py ban 文件.txt 原剧词表.txt`：查原剧的名字和标志性词有没有漏换
- `python3 xg.py overlap 原剧文字稿.txt 文件.txt [--n 8]`：查和原剧连续 n 字相同的句子
- `python3 xg.py docx 输入.txt 输出.docx`：生成朴素排版的 Word（首行居中加粗作标题）
- `python3 xg.py txt 输入.docx 输出.txt`：Word 转回纯文字

```python
#!/usr/bin/env python3
"""短剧洗稿改编工具：原剧取字幕、字数统计、格式检查、相似度检查、Word 互转。"""
import re, sys, os, argparse, subprocess, tempfile, difflib
from collections import Counter

RANGES = [(0x3400, 0x9fff), (0xf900, 0xfaff), (0x3000, 0x303f), (0xff00, 0xffef)]
EXTRA = [0x2014, 0x2026, 0x2018, 0x2019, 0x201c, 0x201d, 0x00b7]
CJK = re.compile('[' + ''.join(chr(a) + '-' + chr(b) for a, b in RANGES) + ''.join(chr(c) for c in EXTRA) + ']')
HAN = re.compile('[' + chr(0x3400) + '-' + chr(0x9fff) + ']')
ASCII_WORD = re.compile(r'[A-Za-z0-9]+')

def wc(s):
    """近似 Word / WPS「字数」：每个中文字和全角标点算 1，每串英文或数字算 1。"""
    return len(CJK.findall(s)) + len(ASCII_WORD.findall(CJK.sub(' ', s)))

def lines_of(path):
    return [l.rstrip() for l in open(path, encoding='utf-8').read().splitlines()]

def report(bad):
    if bad:
        print(f'\n未通过 {len(bad)} 项：')
        for b in bad: print(' - ' + b)
        sys.exit(1)
    print('\n全部通过')

def ep_num(name):
    b = os.path.splitext(os.path.basename(name))[0]
    m = re.search(r'第\s*(\d+)\s*集', b) or re.search(r'(?i)ep?\s*(\d+)', b) or re.search(r'(\d+)', b)
    return int(m.group(1)) if m else 0

# ---------- 原剧视频：取字幕、抽帧 ----------
def videos_in(src):
    exts = ('.mp4', '.mov', '.mkv', '.flv', '.avi', '.ts', '.m4v', '.webm')
    if os.path.isdir(src):
        fs = [os.path.join(src, f) for f in os.listdir(src) if f.lower().endswith(exts)]
    else:
        fs = [src]
    fs = sorted(fs, key=ep_num)
    dup = [k for k, c in Counter(map(ep_num, fs)).items() if c > 1]
    if dup: sys.exit(f'这些集号对应了多个视频文件，先把文件名改成带「第N集」的：{dup}')
    return fs

def duration(v):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', v],
                         capture_output=True, text=True).stdout.strip()
    return float(out or 0)

def has_sub_track(v):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 's', '-show_entries', 'stream=index',
                          '-of', 'csv=p=0', v], capture_output=True, text=True).stdout.strip()
    return bool(out)

def subs(src, outdir, top, bottom, fps):
    os.makedirs(outdir, exist_ok=True)
    ocr = None
    for v in videos_in(src):
        n = ep_num(v); dst = os.path.join(outdir, f'原剧第{n:02d}集.txt')
        if has_sub_track(v):
            srt = os.path.join(tempfile.mkdtemp(), 'a.srt')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', v, '-map', '0:s:0', srt], check=True)
            txt = [l.strip() for l in open(srt, encoding='utf-8', errors='ignore')
                   if l.strip() and not re.match(r'^\d+$|^\d\d:\d\d', l.strip())]
            open(dst, 'w', encoding='utf-8').write('\n'.join(txt) + '\n')
            print(f'{os.path.basename(v)}：内嵌字幕轨 → {dst}'); continue
        if ocr is None:
            from rapidocr_onnxruntime import RapidOCR
            ocr = RapidOCR()
        d = tempfile.mkdtemp()
        subprocess.run(['ffmpeg', '-v', 'error', '-i', v, '-vf',
                        f'fps={fps},crop=iw:ih*{bottom - top:.3f}:0:ih*{top:.3f}', f'{d}/%05d.png'], check=True)
        frames = []
        for f in sorted(os.listdir(d)):
            r, _ = ocr(os.path.join(d, f))
            frames.append([(x[1], float(x[2])) for x in (r or []) if float(x[2]) >= 0.75 and HAN.search(x[1])])
        cnt = Counter(t for fr in frames for t in {x[0] for x in fr})
        fixed = {t for t, c in cnt.items() if c > max(3, len(frames) * 0.4)}   # 台标、水印、常驻剧名
        groups, prev = [], ''
        for i, fr in enumerate(frames):
            keep = [x for x in fr if x[0] not in fixed]
            t = ''.join(x[0] for x in keep)
            if not t:
                prev = ''; continue
            conf = min(x[1] for x in keep)
            if prev and difflib.SequenceMatcher(None, t, prev).ratio() > 0.6:
                groups[-1][1].append((t, conf))
            else:
                groups.append((i / fps, [(t, conf)]))
            prev = t
        out = []
        for sec, vs in groups:   # 同一句字幕取置信度够高的最完整写法
            good = [g for g in vs if g[1] >= 0.8] or vs
            best = max(good, key=lambda g: (len(g[0]), g[1]))[0]
            out.append(f'[{int(sec // 60):02d}:{int(sec % 60):02d}] {best}')
        open(dst, 'w', encoding='utf-8').write('\n'.join(out) + '\n')
        few = len(out) < max(3, duration(v) / 15)
        print(f'{os.path.basename(v)}：OCR 硬字幕 {len(out)} 句 → {dst}' + ('（识别到的很少，先用 probe 看字幕位置）' if few else ''))

def sheet(src, outdir, n):
    os.makedirs(outdir, exist_ok=True)
    for v in videos_in(src):
        k = ep_num(v); dur = duration(v) or 60
        dst = os.path.join(outdir, f'原剧第{k:02d}集_画面.jpg')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', v, '-vf',
                        f'fps={n / dur:.5f},scale=360:-2,tile=3x{(n + 2) // 3}', '-frames:v', '1', '-q:v', '4', dst], check=True)
        print('已生成', dst)

def probe(v, outdir):
    os.makedirs(outdir, exist_ok=True)
    dst = os.path.join(outdir, 'probe.jpg')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(min(10, duration(v) / 2)), '-i', v, '-frames:v', '1',
                    '-vf', "drawgrid=w=iw:h=ih/10:t=2:c=red@0.8", dst], check=True)
    print(f'已生成 {dst}（红线把画面高度分成 10 份，用来判断字幕在第几份，换算成 --top/--bottom）')

# ---------- 短剧设定 ----------
HOT_NAMES = ['林晚', '苏晚', '苏念', '沈清', '顾北辰', '陆景深', '傅寒川', '江辰', '叶凡', '叶辰', '萧炎', '林凡', '楚风']

def check_setting(path, eps):
    L = [l.strip() for l in lines_of(path)]
    bad = []
    def section(title):
        idx = [i for i, l in enumerate(L) if l.startswith(title)]
        if not idx:
            bad.append(f'缺少「{title}」部分'); return []
        i = idx[0] + 1; out = []
        while i < len(L) and not re.match(r'^[一二三四五]、', L[i]):
            out.append(L[i]); i += 1
        return out
    if not any(l.startswith('《') for l in L[:3]):
        bad.append('第一行缺少《剧名》')
    one = [l for l in section('一、一句话故事') if l]
    if one:
        n = wc(''.join(one)); print(f'一句话故事：{n} 字')
        if n > 70: bad.append(f'一句话故事 {n} 字，超过 70')
    syn = [l for l in section('二、故事梗概') if l]
    if syn:
        n = wc(''.join(syn)); print(f'故事梗概：{n} 字，{len(syn)} 段')
        if len(syn) > 1: bad.append('故事梗概必须是一整段')
        if not 2000 <= n <= 3000: bad.append(f'故事梗概 {n} 字，不在 2000–3000')
    bio = section('三、人物小传'); cur = None; bios = {}
    for l in bio:
        if not l: continue
        if '｜' in l and wc(l) <= 40: cur = l; bios[cur] = ''
        elif cur: bios[cur] += l
    print(f'人物小传：{len(bios)} 人')
    for k, v in bios.items():
        n = wc(v)
        if not 150 <= n <= 200: bad.append(f'小传「{k}」正文 {n} 字，不在 150–200')
    firsts = Counter(k[0] for k in bios)
    for ch, c in firsts.items():
        if c > 2: warn_print(f'有 {c} 个角色姓名首字都是「{ch}」，注意观众是否分得清（一家人同姓可忽略）')
    out = section('四、分集大纲'); ep = None; eps_d = {}
    for l in out:
        if not l: continue
        m = re.match(r'^第(\d+)集[：:]', l)
        if m: ep = int(m.group(1)); eps_d[ep] = []; continue
        if ep is not None: eps_d[ep].append(l)
    print(f'分集大纲：{len(eps_d)} 集')
    if sorted(eps_d) != list(range(1, eps + 1)):
        bad.append(f'大纲集数不是连续的第 1–{eps} 集')
    for k, ls in sorted(eps_d.items()):
        if [x[:2] for x in ls][:3] != ['开头', '中间', '结尾']: bad.append(f'第{k}集 缺开头/中间/结尾三段')
        n = wc(''.join(re.sub(r'^(开头|中间|结尾)[：:]', '', x) for x in ls))
        if not 100 <= n <= 150: bad.append(f'第{k}集 大纲 {n} 字，不在 100–150')
    full = '\n'.join(L)
    for nm in HOT_NAMES:
        if nm in full: bad.append(f'用了短剧高频名「{nm}」')
    report(bad)

def warn_print(s):
    print('提示：' + s)

# ---------- 剧本正文 ----------
SIMILE = re.compile(r'宛如|犹如|如同|仿佛|似乎|好像|恍若|恍如|似的|一般地|像.{0,15}(一样|似的|一般)|(?<![画录图头雕肖影镜佛神人塑遗偶])像')
VAGUE = re.compile(r'显然|看得出|不由得|(?<![手掌])心中|心头|内心|涌上|暖流|寒意')
UNIT = re.compile(r'\d+\s*[丈尺寸里]|[一二三四五六七八九十百半几]+[丈尺寸](?!步)')
HOT = ['仿佛', '似乎', '宛如', '如同', '缓缓', '轻轻', '深深', '不禁', '瞬间', '一时间', '顿时',
       '心中一震', '心头一紧', '涌上心头', '内心深处', '闪过一丝', '嘴角勾起', '嘴角微微上扬',
       '呢喃', '喃喃自语', '目光交汇', '不约而同', '意味深长', '空气仿佛凝固', '时间仿佛静止']
SCENE = re.compile(r'^\d+-\d+\s+(日|夜|晨|黄昏)/(内|外)\s+\S+')

def parse_eps(L):
    eps = []; cur = None
    for l in L:
        s = l.strip()
        m = re.match(r'^第\s*(\d+)\s*集(\s*[：:].*)?$', s)
        if m: cur = {'n': int(m.group(1)), 'lines': []}; eps.append(cur); continue
        if cur is not None and s: cur['lines'].append(s)
    return eps

def check_script(path, lo, hi, free=False):
    L = lines_of(path); bad = []; warn = []
    eps = parse_eps(L)
    nums = [e['n'] for e in eps]
    if nums != list(range(nums[0] if nums else 1, (nums[0] if nums else 1) + len(nums))):
        bad.append('集号不连续或有重复')
    full = '\n'.join(L)
    for w in HOT:
        c = full.count(w)
        if c > 3: bad.append(f'高频词「{w}」出现 {c} 次（全剧上限 3）')
    sizes = []
    for e in eps:
        n, ls = e['n'], e['lines']
        if not free and (not ls or ls[-1] != '（本集完）'): bad.append(f'第{n}集 没有以「（本集完）」结尾')
        body = [x for x in ls if x != '（本集完）']
        c = wc(''.join(body)); sizes.append(c)
        flag = '' if lo <= c <= hi else '  ← 超出范围'
        print(f'第{n}集：{c} 字{flag}')
        if flag: bad.append(f'第{n}集 {c} 字，不在 {lo}–{hi}')
        scenes = [x for x in body if re.match(r'^\d+-\d+', x)]
        for x in ([] if free else scenes):
            if not SCENE.match(x): bad.append(f'第{n}集 场次标记格式不对：{x}')
            elif not x.startswith(f'{n}-'): bad.append(f'第{n}集 场次号与集号不符：{x}')
        if not free and not 2 <= len(scenes) <= 3: warn.append(f'第{n}集 有 {len(scenes)} 场（1 分钟一集建议 2–3 场）')
        if not free and body and not re.match(r'^\d+-\d+', body[0]): bad.append(f'第{n}集 第一行不是场次标记')
        os_n = 0
        for x in body:
            if x.startswith('OS（'):
                os_n += 1
                if wc(x.split('：', 1)[-1]) > 20: bad.append(f'第{n}集 OS 超过 20 字：{x}')
            if x.startswith('△'):
                t = x[1:].strip()
                if wc(t) > 40: bad.append(f'第{n}集 △行超过 40 字：{x}')
                for rx, why in ((SIMILE, '比喻/猜测词'), (VAGUE, '心理或抽象描写'), (UNIT, '非公制单位')):
                    m = rx.search(t)
                    if m: bad.append(f'第{n}集 △行含{why}「{m.group(0)}」：{x}')
            elif re.match(r'^\d+-\d+', x) or x.startswith('（音效') or x.startswith('OS（'):
                pass
            elif '：' in x[:20]:
                said = re.sub(r'^[^：]+：(（[^）]*）)?', '', x)
                for sent in re.split(r'[。！？!?…]+', said):
                    if wc(sent) > 25: warn.append(f'第{n}集 台词单句超过 25 字，口语里偏长：{x}'); break
            elif not free:
                warn.append(f'第{n}集 这一行不是场次、△行、台词或音效：{x}')
        if os_n > 2: bad.append(f'第{n}集 OS {os_n} 处（上限 2）')
    if sizes: print(f'共 {len(eps)} 集，单集 {min(sizes)}–{max(sizes)} 字')
    for w in warn: print('提示：' + w)
    report(bad)

# ---------- 相似度：原剧词、原剧台词 ----------
def ban(path, words_path):
    words = [w.strip() for w in open(words_path, encoding='utf-8') if w.strip()] + HOT_NAMES
    L = lines_of(path); hits = []
    for i, l in enumerate(L, 1):
        for w in words:
            if w in l: hits.append(f'第{i}行 出现「{w}」：{l[:40]}')
    report(hits)

def norm(s):
    return ''.join(HAN.findall(s))

def overlap(orig_path, new_path, n):
    o = norm(open(orig_path, encoding='utf-8').read())
    grams = {o[i:i + n] for i in range(len(o) - n + 1)}
    hits = []
    for i, l in enumerate(lines_of(new_path), 1):
        t = norm(l); j = 0
        while j <= len(t) - n:
            if t[j:j + n] in grams:
                k = j + n
                while k < len(t) and t[j:k + 1] in o: k += 1
                hits.append(f'第{i}行 与原剧连续 {k - j} 字相同「{t[j:k]}」：{l[:40]}'); j = k
            else:
                j += 1
    report(hits)

# ---------- Word 互转 ----------
def to_docx(src, dst):
    from docx import Document
    from docx.shared import Pt
    from docx.oxml.ns import qn
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    doc = Document()
    st = doc.styles['Normal']; st.font.name = '宋体'; st.font.size = Pt(11)
    st.element.rPr.rFonts.set(qn('w:eastAsia'), '宋体')
    first = True
    for l in lines_of(src):
        s = l.strip(); p = doc.add_paragraph()
        if not s: continue
        r = p.add_run(s)
        if first:
            r.bold = True; r.font.size = Pt(16); p.alignment = WD_ALIGN_PARAGRAPH.CENTER; first = False
        elif re.match(r'^([一二三四五]、|第\d+集)', s) or ('｜' in s and wc(s) <= 40):
            r.bold = True
    doc.save(dst); print('已生成', dst)

def to_txt(src, dst):
    from docx import Document
    ps = [p.text.strip() for p in Document(src).paragraphs]
    open(dst, 'w', encoding='utf-8').write('\n'.join(p for p in ps if p) + '\n')
    print('已生成', dst)

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('mode', choices=['probe', 'subs', 'sheet', 'setting', 'script', 'ban', 'overlap', 'docx', 'txt'])
    ap.add_argument('src'); ap.add_argument('dst', nargs='?')
    ap.add_argument('--eps', type=int, default=60)
    ap.add_argument('--min', type=int, default=770); ap.add_argument('--max', type=int, default=850)
    ap.add_argument('--free-format', action='store_true')
    ap.add_argument('--top', type=float, default=0.62); ap.add_argument('--bottom', type=float, default=0.92)
    ap.add_argument('--fps', type=float, default=1)
    ap.add_argument('--frames', type=int, default=9)
    ap.add_argument('--n', type=int, default=8)
    a = ap.parse_args()
    if a.mode == 'probe': probe(a.src, a.dst or '.')
    elif a.mode == 'subs': subs(a.src, a.dst or '原剧文字稿', a.top, a.bottom, a.fps)
    elif a.mode == 'sheet': sheet(a.src, a.dst or '原剧画面', a.frames)
    elif a.mode == 'setting': check_setting(a.src, a.eps)
    elif a.mode == 'script': check_script(a.src, a.min, a.max, a.free_format)
    elif a.mode == 'ban': ban(a.src, a.dst)
    elif a.mode == 'overlap': overlap(a.src, a.dst, a.n)
    elif a.mode == 'docx': to_docx(a.src, a.dst)
    else: to_txt(a.src, a.dst)
```
````

## 来源与版本

- 《短剧洗稿 Skill》（抖音，归档所记发布日期 2026-11-19，归档编号 017）。
