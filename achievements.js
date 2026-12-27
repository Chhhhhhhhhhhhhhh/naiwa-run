/* 「奶娃快跑」豪华成就系统 v2：60 项高难度热梗成就、详细档案与豆包老师批注、8 阶段位、零卡顿预热动效队列 */
const AchievementSys = (() => {
  const STORAGE_KEY = 'naiwa-achievements-v2';
  const STORAGE_VERSION = 2;

  const safeStorage = {
    get(key) {
      try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; }
      catch (e) { return null; }
    },
    set(key, val) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, val); return true; }
      catch (e) { return false; }
    },
    remove(key) {
      try { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); }
      catch (e) {}
    },
  };

  const CATEGORIES = [
    { id: 'all', label: '全部', icon: '🏆' },
    { id: 'skill', label: '跑酷实力', icon: '🏃' },
    { id: 'item', label: '道具整活', icon: '🎒' },
    { id: 'chaos', label: '惨案奇观', icon: '💥' },
    { id: 'secret', label: '隐藏彩蛋', icon: '🕵️' },
  ];

  const TIER_META = {
    common: { label: '常规成就', tag: '常规' },
    rare: { label: '稀有成就', tag: '稀有' },
    legend: { label: '传说成就', tag: '传说' },
    secret: { label: '隐藏彩蛋', tag: '隐藏' },
  };

  const RANKS = [
    { min: 0, icon: '🍼', title: '早八菜鸟', desc: '刚睡醒，作业还没写完' },
    { min: 5, icon: '🐟', title: '摸鱼学徒', desc: '开始掌握躲老师的基本功' },
    { min: 11, icon: '🛹', title: '校园街溜子', desc: '大学城三条街横着走' },
    { min: 18, icon: '⚡', title: '资深卷王', desc: '走位曼妙，导师看了都沉默' },
    { min: 25, icon: '🛡️', title: '相信光先锋', desc: '护盾加身，大货车见了绕道走' },
    { min: 33, icon: '🚀', title: '奶娃航天员', desc: '天上地下全是你的主场' },
    { min: 40, icon: '🌟', title: '奶娃战神', desc: '肘飞灭霸，甩爆豆包老师' },
    { min: 47, icon: '👑', title: '遥遥领先大宗师', desc: '满成就神话，建议直接保研！' },
    { min: 53, icon: '🎬', title: '导演系系主任', desc: '整条街的剧本都归你管' },
    { min: 60, icon: '🏆', title: '满编梗导大宗师', desc: '六十成就全收录，建议直接出道！' },
  ];

  function defaultStats() {
    return {
      totalRuns: 0,
      totalDistance: 0,
      bestDistance: 0,
      bestCleanDistance: 0,
      bestDietDistance: 0,
      bestSilentDistance: 0,
      bestNoJumpDistance: 0,
      bestNoSlideDistance: 0,
      totalCoins: 0,
      bestRunCoins: 0,
      totalRockets: 0,
      bestFlightPowder: 0,
      totalMagnetPulls: 0,
      maxShieldStack: 0,
      maxRoofChain: 0,
      bestRunRoofs: 0,
      totalRoofs: 0,
      totalBingSlides: 0,
      totalAirSlams: 0,
      totalMemes: 0,
      totalElbows: 0,
      bestRunElbows: 0,
      totalThanosElbows: 0,
      totalTruckElbows: 0,
      totalEscapes: 0,
      totalCatches: 0,
      totalTechHits: 0,
      totalSkips: 0,
      maxRunPauses: 0,
      maxLaneBurst: 0,
      speedrunRips: 0,
      tripleBuffs: 0,
      totalRecords: 0,
      dirEventsCompleted: 0,
      bestRunParcels: 0,
      bestQuizStreak: 0,
      bestRunDrafts: 0,
      bestRunSkills: 0,
      ghostPasses: 0,
      evolutionsActivated: 0,
      bestOverdriveEvents: 0,
      directorEventMask: 0,
      bestEvolutionCount: 0,
    };
  }

  const ACHIEVEMENTS = [
    /* ==================== 一、跑酷实力 (14) ==================== */
    {
      id: 'dist_800', cat: 'skill', tier: 'common', icon: '🧋',
      name: '冲出大学城',
      condText: '单局跑过 800 米',
      summary: '横跨三区，体测都没跑这么拼！',
      detail: '一口气穿过大学城、商业街和公园，体测 800 米都没跑这么拼！',
      teacherNote: '「体测喊脚疼，不交作业跑得倒挺欢？」',
      goal: 800, unit: '米',
      progress: s => s.bestDistance,
    },
    {
      id: 'dist_1500', cat: 'skill', tier: 'rare', icon: '🗺️',
      name: '三区环游打卡王',
      condText: '单局跑过 1500 米',
      summary: '特种兵环游两圈，全程零门票！',
      detail: '一口气绕完两轮三大街区，沿街招牌全记住了你的背影。',
      teacherNote: '「绕校跑两圈不喘气，平时藏挺深啊！」',
      goal: 1500, unit: '米',
      progress: s => s.bestDistance,
    },
    {
      id: 'dist_2500', cat: 'skill', tier: 'rare', icon: '🏃',
      name: '长跑特长生',
      condText: '单局跑过 2500 米',
      summary: '后期极速路段照样当散步跑！',
      detail: '高速密集车流里照样丝滑穿梭，校田径队已连夜发来免试通知。',
      teacherNote: '「骑电瓶车都快追不上，鞋底装弹簧了？」',
      goal: 2500, unit: '米',
      progress: s => s.bestDistance,
    },
    {
      id: 'dist_4000', cat: 'skill', tier: 'legend', icon: '🏆',
      name: '遥遥领先',
      condText: '单局跑过 4000 米',
      summary: '豆包老师跑断腿，建议直接保研！',
      detail: '四千米毫秒级精准闪避，全大学城大屏都在循环播放：遥遥领先！',
      teacherNote: '「今天作业给你免一半，先停下来！」',
      goal: 4000, unit: '米',
      progress: s => s.bestDistance,
    },
    {
      id: 'dist_6000', cat: 'skill', tier: 'legend', icon: '👑',
      name: '大学城传说',
      condText: '单局跑过 6000 米',
      summary: '从未交过作业的终极跑酷神话！',
      detail: '九轮街区跑出火星子，豆包老师已坐地喝枸杞茶放弃治疗。',
      teacherNote: '「退休前最难抓的学生，非你莫属！」',
      goal: 6000, unit: '米',
      progress: s => s.bestDistance,
    },
    {
      id: 'total_dist_10k', cat: 'skill', tier: 'rare', icon: '🧭',
      name: '十公里逃亡者',
      condText: '累计跑过 10,000 米',
      summary: '逃学总里程正式迈入万米俱乐部！',
      detail: '累计狂奔十公里，相当于绕标准操场整整跑了二十五圈。',
      teacherNote: '「今天微信步数榜第一肯定是你吧？」',
      goal: 10000, unit: '米',
      progress: s => s.totalDistance,
    },
    {
      id: 'total_dist_30k', cat: 'skill', tier: 'legend', icon: '🌍',
      name: '绕校马拉松',
      condText: '累计跑过 30,000 米',
      summary: '三万米耐力拉满，跑鞋报废十双！',
      detail: '三万米直逼全马距离，大学城每块地砖都见证了你的蜕变。',
      teacherNote: '「跑道都磨平一层，体育老师让我谢你！」',
      goal: 30000, unit: '米',
      progress: s => s.totalDistance,
    },
    {
      id: 'no_stumble_1000', cat: 'skill', tier: 'rare', icon: '✨',
      name: '从从容容游刃有余',
      condText: '单局零失误跑过 1000 米',
      summary: '一千米零磕碰，走位曼妙如红毯！',
      detail: '整整一千米零碰撞零踉跄，把「过程基础走位不基础」拉满。',
      teacherNote: '「写卷子要是有这细心，早拿满分了！」',
      goal: 1000, unit: '米',
      progress: s => s.bestCleanDistance,
    },
    {
      id: 'no_stumble_2200', cat: 'skill', tier: 'legend', icon: '💎',
      name: '无伤神走位',
      condText: '单局零失误跑过 2200 米',
      summary: '连风都抓不住衣角的零伤大师！',
      detail: '高速路段连续 2200 米零绊倒，堪称外科手术级极限微操。',
      teacherNote: '「衣角都没摸到，你这真是纯手打的？！」',
      goal: 2200, unit: '米',
      progress: s => s.bestCleanDistance,
    },
    {
      id: 'roof_chain_3', cat: 'skill', tier: 'rare', icon: '🚚',
      name: '屋顶飞人',
      condText: '不落地连踩 3 辆货车顶',
      summary: '地面太烫脚，奶娃专走高架线！',
      detail: '脚不沾地凌空连跨三辆大货车，货车司机听声至今怀疑人生。',
      teacherNote: '「快下来！踩坏物流专车要赔钱的！」',
      goal: 3, unit: '辆',
      progress: s => s.maxRoofChain,
    },
    {
      id: 'roof_run_12', cat: 'skill', tier: 'rare', icon: '🛣️',
      name: '高架专线常客',
      condText: '单局踩上 12 辆货车顶',
      summary: '一局踩遍十二辆车顶，车流变楼梯！',
      detail: '专挑斜坡货车往上冲，把整条物流车队当成了自家空中阳台。',
      teacherNote: '「物流客服刚打电话让我管管爱爬车的你！」',
      goal: 12, unit: '辆',
      progress: s => s.bestRunRoofs,
    },
    {
      id: 'roof_total_60', cat: 'skill', tier: 'common', icon: '🏗️',
      name: '货车质检员',
      condText: '累计踩上 60 辆货车顶',
      summary: '六十辆货车顶承重全部质检合格！',
      detail: '累计质检 60 辆车顶铁皮弹性，荣获奶娃物流荣誉检验官。',
      teacherNote: '「质检费结一下，顺便把练习册补了！」',
      goal: 60, unit: '辆',
      progress: s => s.totalRoofs,
    },
    {
      id: 'bing_slider_20', cat: 'skill', tier: 'common', icon: '🥞',
      name: '拒绝画大饼',
      condText: '滑铲穿过 20 次画饼',
      summary: '二十张大饼，老子一个都不吃！',
      detail: '二十次贴地「奶蛋出击」钻过巨型画饼，连粒芝麻都没沾到。',
      teacherNote: '「滑铲很丝滑，期中测验可划不过去！」',
      goal: 20, unit: '次',
      progress: s => s.totalBingSlides,
    },
    {
      id: 'air_slam_30', cat: 'skill', tier: 'rare', icon: '☄️',
      name: '天降奶蛋',
      condText: '半空下滑急坠 30 次',
      summary: '滞空太慢？一记奶蛋速降解决！',
      detail: '三十次半空急坠接落地滚蛋，把滞空时间压榨到了极致。',
      teacherNote: '「咣咣砸柏油路，教务处吊灯都在晃！」',
      goal: 30, unit: '次',
      progress: s => s.totalAirSlams,
    },

    /* ==================== 二、道具整活 (14) ==================== */
    {
      id: 'coins_150', cat: 'item', tier: 'common', icon: '🍼',
      name: '干奶达人',
      condText: '单局收集 150 奶币',
      summary: '一局豪饮一百五，钙质直接超标！',
      detail: '地面车顶天上全扫光，奶白大肚皮吨吨吨喝得满脸满足。',
      teacherNote: '「喝这么多奶不怕跑岔气？慢点喝！」',
      goal: 150, unit: '币',
      progress: s => s.bestRunCoins,
    },
    {
      id: 'coins_350', cat: 'item', tier: 'rare', icon: '🥛',
      name: '吨吨吨狂魔',
      condText: '单局收集 350 奶币',
      summary: '赛道奶瓶一扫而空，身后寸奶不生！',
      detail: '三线暴风吸入 350 奶币，666 超市补货员刚摆完货架又空了。',
      teacherNote: '「书包里装的不是作业全是奶瓶吧？」',
      goal: 350, unit: '币',
      progress: s => s.bestRunCoins,
    },
    {
      id: 'coins_600', cat: 'item', tier: 'legend', icon: '🏰',
      name: '移动乳业帝国',
      condText: '单局收集 600 奶币',
      summary: '单局六百奶币入账，直接上市敲钟！',
      detail: '超长续航吃满火箭与磁吸爆发，奶昔商业街愿把冠名权送你！',
      teacherNote: '「单局六百币，要不资助学校修新操场？」',
      goal: 600, unit: '币',
      progress: s => s.bestRunCoins,
    },
    {
      id: 'total_coins_1500', cat: 'item', tier: 'common', icon: '💰',
      name: '奶币大亨',
      condText: '累计收集 1,500 奶币',
      summary: '赛博对账完毕，大学城小富豪！',
      detail: '累计进账 1500 奶币，够包下奶茶研究所整季招牌珍珠奶昔。',
      teacherNote: '「这么富，请老师喝杯热美式不过分吧？」',
      goal: 1500, unit: '币',
      progress: s => s.totalCoins,
    },
    {
      id: 'total_coins_5000', cat: 'item', tier: 'legend', icon: '🏦',
      name: '大学城首富',
      condText: '累计收集 5,000 奶币',
      summary: '五千奶币堆成金山，实现财富自由！',
      detail: '坐拥 5000 奶币，连小卖部老板见了你都要提前铺红毯迎接。',
      teacherNote: '「富归富，作业可不能拿奶币买通哦！」',
      goal: 5000, unit: '币',
      progress: s => s.totalCoins,
    },
    {
      id: 'rocket_5', cat: 'item', tier: 'common', icon: '🚀',
      name: '奶娃航天局',
      condText: '搭乘火箭升空 5 次',
      summary: '五次点火发射成功，屁股微烫！',
      detail: '五次载人高空试飞成功，十米云端俯瞰豆包老师绝望呼喊。',
      teacherNote: '「校园空域禁止私发火箭！都第五回了！」',
      goal: 5, unit: '次',
      progress: s => s.totalRockets,
    },
    {
      id: 'rocket_15', cat: 'item', tier: 'rare', icon: '🛸',
      name: '常驻空间站',
      condText: '搭乘火箭升空 15 次',
      summary: '地面太堵车，定居十米平流层！',
      detail: '十五次火箭冲上云霄，坐高空航线比坐校园摆渡车还熟。',
      teacherNote: '「下次作业是不是要太空舱空投下来？」',
      goal: 15, unit: '次',
      progress: s => s.totalRockets,
    },
    {
      id: 'powder_haul_5', cat: 'item', tier: 'rare', icon: '🥫',
      name: '云端干奶粉',
      condText: '单次火箭收集 5 罐奶粉',
      summary: '别人在天上数星星，你在疯狂囤奶粉！',
      detail: '7 秒高空精准变道顺走 5 罐金装奶粉，一趟航班直接赚麻。',
      teacherNote: '「怪不得捡火箭眼冒金光，天上藏私房钱！」',
      goal: 5, unit: '罐',
      progress: s => s.bestFlightPowder,
    },
    {
      id: 'powder_haul_7', cat: 'item', tier: 'legend', icon: '🌌',
      name: '天界进货王',
      condText: '单次火箭收集 7 罐奶粉',
      summary: '一飞七罐满载归，航线一根毛不剩！',
      detail: '高速巡航一罐不漏横扫 7 罐奶粉，堪称航天带货天花板。',
      teacherNote: '「高空补给搬空了，后面同学喝西北风啊？」',
      goal: 7, unit: '罐',
      progress: s => s.bestFlightPowder,
    },
    {
      id: 'sheep_magnet_120', cat: 'item', tier: 'common', icon: '🐑',
      name: '喜羊羊の引力',
      condText: '小羊累计磁吸 120 份补给',
      summary: '小羊一开吸，奶瓶自己长腿进嘴！',
      detail: '呆萌小羊化身便携引力黑洞，隔空吸回 120 份补给躺赢收菜。',
      teacherNote: '「这小羊比我课堂点名器吸引力还强？！」',
      goal: 120, unit: '份',
      progress: s => s.totalMagnetPulls,
    },
    {
      id: 'sheep_magnet_400', cat: 'item', tier: 'rare', icon: '🌀',
      name: '奶瓶黑洞',
      condText: '小羊累计磁吸 400 份补给',
      summary: '四百份补给飞入怀，物理定律失效！',
      detail: '蔚蓝光环一亮，三车道奶瓶瞬间汇成银河奔涌而来，极致解压。',
      teacherNote: '「有磁铁能把你作业吸来办公桌就好了！」',
      goal: 400, unit: '份',
      progress: s => s.totalMagnetPulls,
    },
    {
      id: 'shield_stack_4', cat: 'item', tier: 'rare', icon: '🛡️',
      name: '光之巨人',
      condText: '同时持有 4 层相信光盾',
      summary: '四层金光护体，此刻是移动堡垒！',
      detail: '连攒 4 层相信光盾舍不得撞，浑身金光把路灯都比了下去。',
      teacherNote: '「叠四层盾……老师先戴副墨镜防闪瞎！」',
      goal: 4, unit: '层',
      progress: s => s.maxShieldStack,
    },
    {
      id: 'shield_stack_7', cat: 'item', tier: 'legend', icon: '☀️',
      name: '迪迦本迦',
      condText: '同时持有 7 层相信光盾',
      summary: '七层神盾加身，召唤神龙都够了！',
      detail: '零失误囤出 7 层金盾的顶级仓鼠，前方摆排卡车也只配挠痒。',
      teacherNote: '「七层盾？准备硬闯教导主任办公室吗！」',
      goal: 7, unit: '层',
      progress: s => s.maxShieldStack,
    },
    {
      id: 'jntm_5', cat: 'item', tier: 'rare', icon: '🏀',
      name: '练习时长两年半',
      condText: '累计收集 5 个背带篮球',
      summary: '唱跳跑酷五连接球，丝滑无比！',
      detail: '车流中五次稳接旋转背带篮球，这跨步身姿绝对练了不止两年半。',
      teacherNote: '「体育课上篮走步，逃跑接球百发百中？」',
      goal: 5, unit: '次',
      progress: s => s.totalMemes,
    },

    /* ==================== 三、惨案奇观 (12) ==================== */
    {
      id: 'runs_5', cat: 'chaos', tier: 'common', icon: '🎒',
      name: '逃学常客',
      condText: '累计完成 5 局跑酷',
      summary: '作业天天不交，柏油路天天打卡！',
      detail: '五次放学拔腿狂奔，百折不挠的逃学精神感动了路边行道树。',
      teacherNote: '「这周抓你五回了，明天还打算跑？」',
      goal: 5, unit: '局',
      progress: s => s.totalRuns,
    },
    {
      id: 'runs_25', cat: 'chaos', tier: 'rare', icon: '🔥',
      name: '校园老油条',
      condText: '累计完成 25 局跑酷',
      summary: '二十五局实战，闭眼都知道哪有坑！',
      detail: '25 局高强度跑酷洗礼，每个路口的刷车规律已刻进肌肉记忆。',
      teacherNote: '「把这韧劲分十分之一给背单词行不行？」',
      goal: 25, unit: '局',
      progress: s => s.totalRuns,
    },
    {
      id: 'elbow_10', cat: 'chaos', tier: 'common', icon: '💪',
      name: '肘击之王',
      condText: '累计肘飞 10 个障碍物',
      summary: '十连铁肘送障碍上天化作星光！',
      detail: '借盾与火箭神力把 10 个障碍轰进平流层，听见「叮」声超解压。',
      teacherNote: '「校园设施每天少几个，全被你肘飞了！」',
      goal: 10, unit: '次',
      progress: s => s.totalElbows,
    },
    {
      id: 'elbow_40', cat: 'chaos', tier: 'rare', icon: '🏗️',
      name: '拆迁办主任',
      condText: '累计肘飞 40 个障碍物',
      summary: '市政维修队已将你拉进大学城黑名单！',
      detail: '四十个障碍在铁肘下升天，后勤部已拉响防大肚娃红色预警。',
      teacherNote: '「设施维修费超支 500%，账单贴你桌上了！」',
      goal: 40, unit: '次',
      progress: s => s.totalElbows,
    },
    {
      id: 'elbow_100', cat: 'chaos', tier: 'legend', icon: '🚜',
      name: '人形推土机',
      condText: '累计肘飞 100 个障碍物',
      summary: '百肘百中，物理引擎见你喊大哥！',
      detail: '整整 100 次硬核肘击清障，夜空已飘满被你送上天的路障货车。',
      teacherNote: '「百个障碍全飞了，今天咱们以德服人！」',
      goal: 100, unit: '次',
      progress: s => s.totalElbows,
    },
    {
      id: 'elbow_run_8', cat: 'chaos', tier: 'rare', icon: '💥',
      name: '一路横推',
      condText: '单局肘飞 8 个障碍物',
      summary: '单局连肘八个，主打绝不绕路！',
      detail: '单局狂肘 8 个障碍一路平推，硬把跑酷玩成了无双割草游戏。',
      teacherNote: '「好端端的马路被你肘成拆迁现场了！」',
      goal: 8, unit: '次',
      progress: s => s.bestRunElbows,
    },
    {
      id: 'elbow_thanos_3', cat: 'chaos', tier: 'rare', icon: '🧤',
      name: '灭霸？三肘子的事！',
      condText: '正面肘飞 3 次灭霸',
      summary: '打响指前先问奶娃胳膊肘答不答应！',
      detail: '紫薯精三次刚要打响指就被你迎面肘进外太空，手套沦为笑话。',
      teacherNote: '「灭霸都能肘飞，今晚三张卷子也能秒吧？」',
      goal: 3, unit: '次',
      progress: s => s.totalThanosElbows,
    },
    {
      id: 'elbow_truck_15', cat: 'chaos', tier: 'rare', icon: '🚛',
      name: '徒手掀卡车',
      condText: '累计肘飞 15 辆大货车',
      summary: '几吨重物流卡车，一肘照样起飞！',
      detail: '十几米加长货车撞上开盾的你照样翻滚成流星，牛顿直呼内行。',
      teacherNote: '「十五辆卡车！物流老总在校门口等你呢！」',
      goal: 15, unit: '辆',
      progress: s => s.totalTruckElbows,
    },
    {
      id: 'escape_5', cat: 'chaos', tier: 'common', icon: '💨',
      name: '脚底抹油',
      condText: '被追捕后成功甩开 5 次',
      summary: '五次丝血脱险，走位就是不基础！',
      detail: '五次绊倒后顶住豆包老师贴身追捕稳稳甩开，心态堪比拆弹专家。',
      teacherNote: '「每次都差半步抓到，鞋底抹多少油了？」',
      goal: 5, unit: '次',
      progress: s => s.totalEscapes,
    },
    {
      id: 'escape_15', cat: 'chaos', tier: 'rare', icon: '🐍',
      name: '滑不留手泥鳅娃',
      condText: '被追捕后成功甩开 15 次',
      summary: '十五次绝境逃生，根本抓不住！',
      detail: '十五次从老师眼皮底下惊险溜走，绊倒对你只是心跳开胃菜。',
      teacherNote: '「呼…跑不动了，这学期逃生课给你满分！」',
      goal: 15, unit: '次',
      progress: s => s.totalEscapes,
    },
    {
      id: 'caught_10', cat: 'chaos', tier: 'common', icon: '📝',
      name: '补作业专业户',
      condText: '累计被抓补作业 10 次',
      summary: '办公室饮水机和草稿纸都认得你了！',
      detail: '十次被拎回办公室补作业，连「明天一定交」都念出了播音腔。',
      teacherNote: '「老位置坐好！黑笔错题本都给你备齐了！」',
      goal: 10, unit: '次',
      progress: s => s.totalCatches,
    },
    {
      id: 'hit_tech_8', cat: 'chaos', tier: 'common', icon: '📱',
      name: '低头族现世报',
      condText: '撞上手机墙或闹钟 8 次',
      summary: '熬夜刷手机加早八，八连精准暴击！',
      detail: '八次一头栽进手机墙和早八闹钟，当代两大克星跑酷里照样制裁你。',
      teacherNote: '「走路别看手机、晚上早点睡，现在信了吧？」',
      goal: 8, unit: '次',
      progress: s => s.totalTechHits,
    },

    /* ==================== 四、隐藏彩蛋 (10) ==================== */
    {
      id: 'speedrun_rip', cat: 'secret', tier: 'secret', secret: true, icon: '🛌',
      name: '开局即下班',
      hint: '提示：以最快速度向老师自首…',
      condText: '35 米内被豆包老师抓获',
      summary: '史上最快交作业速通纪录！',
      detail: '刚喊完「冲鸭」不到两秒就光速芭比Q，分明是想回办公室坐着。',
      teacherNote: '「主动自首模范生，奖励多抄两遍古诗！」',
      goal: 1, unit: '次',
      progress: s => s.speedrunRips,
    },
    {
      id: 'diet_master', cat: 'secret', tier: 'secret', secret: true, icon: '🧘',
      name: '戒奶大师',
      hint: '提示：滴奶不沾，硬扛很远…',
      condText: '单局 0 奶币跑过 260 米',
      summary: '二百六十米滴奶未沾，自律天花板！',
      detail: '刻意绕开满街金黄奶瓶硬撑 260 米，反直觉微操功力令人叹服。',
      teacherNote: '「最爱的奶瓶都能忍 260 米，悟道成仙了？」',
      goal: 260, unit: '米',
      progress: s => s.bestDietDistance,
    },
    {
      id: 'pause_slacker', cat: 'secret', tier: 'secret', secret: true, icon: '☕',
      name: '摸鱼大师',
      hint: '提示：一局里反复带薪歇息…',
      condText: '单局手动暂停 5 次',
      summary: '跑两步歇口气，暂停键按出包浆！',
      detail: '一局祭出五次战术暂停，硬把生死逃亡玩成了精致下午茶。',
      teacherNote: '「隔十秒世界定格一次，你学会时停了？」',
      goal: 5, unit: '次',
      progress: s => s.maxRunPauses,
    },
    {
      id: 'skip_cutscene_10', cat: 'secret', tier: 'secret', secret: true, icon: '⏩',
      name: '真没空陪你闹了',
      hint: '提示：不听唠叨，狂按一键快进…',
      condText: '累计跳过过场动画 10 次',
      summary: '老师嘴没张开，你已十次光速跳过！',
      detail: '十次果断跳过开场与被抓说教，时间就是里程的冷酷效率党。',
      teacherNote: '「十次没念完台词了，给老师留点戏份啊！」',
      goal: 10, unit: '次',
      progress: s => s.totalSkips,
    },
    {
      id: 'lane_dancer', cat: 'secret', tier: 'secret', secret: true, icon: '💃',
      name: '凌波微步',
      hint: '提示：5 秒内疯狂左右横跳…',
      condText: '5 秒内连续换道 18 次',
      summary: '五秒十八次横跳，晃出残影！',
      detail: '五秒三道狂扭十八次，配音都跟不上，身后豆包老师当场晕车。',
      teacherNote: '「别晃了眼睛看花了，你键盘还好吗？」',
      goal: 18, unit: '次',
      progress: s => s.maxLaneBurst,
    },
    {
      id: 'silent_ninja', cat: 'secret', tier: 'secret', secret: true, icon: '🤫',
      name: '工位偷偷玩',
      hint: '提示：班味最重的静音潜行挑战…',
      condText: '单局静音跑过 600 米',
      summary: '表情严肃像写周报，静音狂飙六百米！',
      detail: '关掉声音一本正经狂飙 600 米，每句「冲鸭」都在心底回响。',
      teacherNote: '「嘘…领导路过记得秒按 P 键暂停！」',
      goal: 600, unit: '米',
      progress: s => s.bestSilentDistance,
    },
    {
      id: 'no_jump_300', cat: 'secret', tier: 'secret', secret: true, icon: '🦶',
      name: '脚踏实地',
      hint: '提示：全程双脚不离地跑很远…',
      condText: '单局 0 跳跃跑过 300 米',
      summary: '三百米一次没跳，纯靠走位滑铲！',
      detail: '扣掉跳跃键全凭换道与滑铲硬闯 300 米，主打一个脚踏实地。',
      teacherNote: '「一步不跳跑三百米，地板走位有东西！」',
      goal: 300, unit: '米',
      progress: s => s.bestNoJumpDistance,
    },
    {
      id: 'no_slide_500', cat: 'secret', tier: 'secret', secret: true, icon: '🧍',
      name: '宁折不弯',
      hint: '提示：腰板笔直，绝不低头滚蛋…',
      condText: '单局 0 滑铲跑过 500 米',
      summary: '五百米挺直腰板，绝不按一次滑铲！',
      detail: '全程挺直站姿靠换道跳跃硬闯 500 米，这份傲骨全校鼓掌。',
      teacherNote: '「腰板这么直，上课坐姿也保持这样啊！」',
      goal: 500, unit: '米',
      progress: s => s.bestNoSlideDistance,
    },
    {
      id: 'triple_buff', cat: 'secret', tier: 'secret', secret: true, icon: '🌈',
      name: '满身外挂',
      hint: '提示：盾、火箭、小羊三神装同框…',
      condText: '同时生效光盾 + 火箭 + 小羊',
      summary: '三神装同框发光，宇宙中心就是你！',
      detail: '金盾护体、火箭升空再配小羊狂吸奶粉，全服认证梦幻欧皇瞬间。',
      teacherNote: '「盾加火箭加小羊…这局不算你开挂了！」',
      goal: 1, unit: '次',
      progress: s => s.tripleBuffs,
    },
    {
      id: 'new_record_5', cat: 'secret', tier: 'secret', secret: true, icon: '📈',
      name: '卷王进化论',
      hint: '提示：不断打破自己的最佳纪录…',
      condText: '累计刷新最佳距离 5 次',
      summary: '五次打破个人上限，卷王永不止步！',
      detail: '五次突破个人最佳距离，真正的强者只把昨天的自己甩在身后。',
      teacherNote: '「进步这么快，发你一张三好逃学奖状！」',
      goal: 5, unit: '次',
      progress: s => s.totalRecords,
    },
    /* ==================== 导演模式扩展 (10) ==================== */
    {
      id: 'dir_first', cat: 'skill', tier: 'common', icon: '🎬',
      name: '导演首秀',
      condText: '自然完成 1 次街道异变',
      summary: '第一次喊 Action，整条街都得听你的！',
      detail: '不提前夭折、不被老师半路抓走，完整跑完一次街道异变，正式领到导演筒。',
      teacherNote: '「不好好跑操改当导演了？下一部戏拍你写检讨！」',
      goal: 1, unit: '次',
      progress: s => s.dirEventsCompleted,
    },
    {
      id: 'dir_parcel_40', cat: 'item', tier: 'common', icon: '📦',
      name: '快递自由',
      condText: '单局撞碎 40 个软纸箱',
      summary: '别人的快递随便撞，驿站老板连夜拉黑！',
      detail: '单局撞碎 40 个软纸箱，纸箱满天飞，主打一个拆快递不用找剪刀。',
      teacherNote: '「你这快递量是批发来的吧？收件人写你名字了吗就拆！」',
      goal: 40, unit: '个',
      progress: s => s.bestRunParcels,
    },
    {
      id: 'dir_quiz_streak', cat: 'skill', tier: 'rare', icon: '🙋',
      name: '老师的心腹大患',
      condText: '老师查岗连续答对 5 题',
      summary: '抽查五连对，豆包老师怀疑你提前偷了题库！',
      detail: '老师突击查岗连续答对 5 题且中间零失误，答对答快全靠肌肉记忆，老师看了直挠头。',
      teacherNote: '「连对五题？可以啊，那下课来办公室再单独加试一套！」',
      goal: 5, unit: '题',
      progress: s => s.bestQuizStreak,
    },
    {
      id: 'dir_draft_5', cat: 'skill', tier: 'rare', icon: '🃏',
      name: '构筑大师',
      condText: '单局完成 5 次祝福三选一',
      summary: '祝福拿到手软，三选一也能选出花来！',
      detail: '单局完成 5 次祝福三选一，流派构筑思路清晰，成年人的快乐就是全都要。',
      teacherNote: '「选祝福比选志愿还积极，课本复习怎么不见你这么上心？」',
      goal: 5, unit: '次',
      progress: s => s.bestRunDrafts,
    },
    {
      id: 'dir_skill_5', cat: 'skill', tier: 'rare', icon: '⚡',
      name: '梗力全开',
      condText: '单局释放 5 次主动梗技能',
      summary: '技能当平A使，梗力续航比充电宝还猛！',
      detail: '单局主动释放 5 次梗技能，冷却一好就开，整条街都是你的梗力试验田。',
      teacherNote: '「梗是一个接一个，体育课长跑怎么没见你放出个技能来？」',
      goal: 5, unit: '次',
      progress: s => s.bestRunSkills,
    },
    {
      id: 'dir_ghost_pass', cat: 'skill', tier: 'common', icon: '👻',
      name: '我超越了我',
      condText: '首次超越自己的最佳影子',
      summary: '昨天的我很强，但今天我把昨天的我甩没影了！',
      detail: '首次超越自己的最佳影子纪录，真正的对手从来不是别人，而是上一局的自己。',
      teacherNote: '「能打败自己的拖延症就算成功，继续保持！」',
      goal: 1, unit: '次',
      progress: s => s.ghostPasses,
    },
    {
      id: 'dir_evolve', cat: 'item', tier: 'rare', icon: '✨',
      name: '羁绊觉醒',
      condText: '首次激活任意组合进化',
      summary: '拼装完成，神仙羁绊原地发光觉醒！',
      detail: '首次凑齐并激活一组组合进化，道具与祝福产生化学反应，战力与整活齐飞。',
      teacherNote: '「组件搭配挺有一套，物理电路题怎么没见你这么会连线？」',
      goal: 1, unit: '次',
      progress: s => s.evolutionsActivated,
    },
    {
      id: 'dir_overdrive_events', cat: 'chaos', tier: 'legend', icon: '🔥',
      name: '狂暴制片人',
      condText: '单局在 3000m 后狂暴区完成 2 次异变',
      summary: '3000 米后别人保命，你在狂暴区连拍两部大片！',
      detail: '在 3000m 后的狂暴区把街道异变完整做完 2 次，越是后期越敢加戏，神级制片人实锤。',
      teacherNote: '「越到后面越疯是吧？我看你是想把操场掀了！」',
      goal: 2, unit: '次',
      progress: s => s.bestOverdriveEvents,
    },
    {
      id: 'dir_all_six', cat: 'secret', tier: 'legend', icon: '🎞️',
      name: '六边形导演',
      condText: '累计完成全部 6 种街道异变',
      summary: '纸箱、低重力、查岗、磁吸、霓虹、泡泡——六大门派集齐！',
      detail: '累计完整体验并完成全部 6 种街道异变，没有短板的全能导演，档期排到明年。',
      teacherNote: '「花样还挺全！要是德智体美劳也这么全我就给你颁奖状了！」',
      goal: 6, unit: '种',
      progress: s => {
        let m = (Number(s.directorEventMask) || 0) & 63;
        let c = 0;
        while (m) { c += m & 1; m >>>= 1; }
        return c;
      },
    },
    {
      id: 'dir_combo_evolve', cat: 'secret', tier: 'secret', secret: true, icon: '🌟',
      name: '神仙构筑',
      hint: '提示：一局里同时凑齐两组以上的组合进化…',
      condText: '单局同时激活至少 2 组组合进化',
      summary: '一组进化不够看，两组同时觉醒直接封神！',
      detail: '单局同时激活至少 2 组组合进化，多重羁绊叠满，导演看了都得给你递烟。',
      teacherNote: '「你这套连招我板书都写不下，跑操赛博修仙第一人！」',
      goal: 2, unit: '组',
      progress: s => s.bestEvolutionCount,
    },
  ];

  const ACH_BY_ID = Object.create(null);
  for (const a of ACHIEVEMENTS) ACH_BY_ID[a.id] = a;

  function loadState() {
    const fallback = { version: STORAGE_VERSION, unlocked: Object.create(null), stats: defaultStats() };
    const raw = safeStorage.get(STORAGE_KEY);
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return fallback;
      const stats = defaultStats();
      if (parsed.stats && typeof parsed.stats === 'object') {
        for (const key of Object.keys(stats)) {
          const v = Number(parsed.stats[key]);
          if (Number.isFinite(v) && v >= 0) stats[key] = v;
        }
      }
      const unlocked = Object.create(null);
      if (parsed.unlocked && typeof parsed.unlocked === 'object') {
        for (const [id, entry] of Object.entries(parsed.unlocked)) {
          if (!ACH_BY_ID[id]) continue;
          if (typeof entry === 'number' && Number.isFinite(entry)) {
            unlocked[id] = { at: entry, snapshot: '' };
          } else if (entry && typeof entry === 'object') {
            unlocked[id] = {
              at: Number.isFinite(Number(entry.at)) ? Number(entry.at) : Date.now(),
              snapshot: typeof entry.snapshot === 'string' ? entry.snapshot.slice(0, 80) : '',
            };
          }
        }
      }
      return { version: STORAGE_VERSION, unlocked, stats };
    } catch (e) {
      return fallback;
    }
  }

  let data = loadState();
  let dirty = false;
  let saveTimer = null;
  let saveSuppress = false;

  function saveNow() {
    if (saveSuppress) return false;
    const ok = safeStorage.set(STORAGE_KEY, JSON.stringify({
      version: STORAGE_VERSION,
      unlocked: data.unlocked,
      stats: data.stats,
    }));
    if (ok) {
      dirty = false;
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      return true;
    }
    // 写盘失败保留 dirty 并退避重试，避免之后 flush/pagehide 跳过补写造成进度丢档
    dirty = true;
    if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; if (!saveSuppress && dirty) saveNow(); }, 2000);
    return false;
  }

  function flushSave() { if (!saveSuppress && (dirty || saveTimer)) saveNow(); }

  // 外部导入/撤销覆盖 localStorage 前调用：阻断旧内存延迟写盘与 pagehide 回写
  function prepareForExternalReplace() {
    saveSuppress = true;
    dirty = false;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  }
  function setSaveSuppressed(flag) {
    saveSuppress = !!flag;
    if (!saveSuppress && dirty) scheduleSave(false);
  }

  // 所有局内写盘一律延迟至空闲回调或异步宏任务，避免同步 localStorage IPC 阻塞 WebGL 渲染帧
  function scheduleSave(soon = false) {
    if (saveSuppress) return;
    dirty = true;
    if (typeof window === 'undefined') { saveNow(); return; }
    if (saveTimer) {
      if (!soon) return;
      clearTimeout(saveTimer);
    }
    const delay = soon ? 180 : 1200;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!dirty) return;
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(() => { if (dirty) saveNow(); }, { timeout: 600 });
      } else {
        saveNow();
      }
    }, delay);
  }

  function freshRun() {
    return {
      active: false,
      distance: 0,
      coins: 0,
      stumbles: 0,
      cleanDist: 0,
      silentDist: 0,
      lastTickDist: 0,
      roofChain: 0,
      runRoofs: 0,
      lastTruck: null,
      flightPowder: 0,
      runElbows: 0,
      jumps: 0,
      slides: 0,
      pauses: 0,
      laneTimes: [],
      newUnlocked: [],
      dirParcels: 0,
      dirDrafts: 0,
      dirSkills: 0,
      dirOverdriveEvents: 0,
      quizStreak: 0,
    };
  }
  let run = freshRun();

  function unlockedCount() {
    return Object.keys(data.unlocked).length;
  }

  function getRank(count = unlockedCount()) {
    let current = RANKS[0];
    let next = null;
    for (let i = 0; i < RANKS.length; i++) {
      if (count >= RANKS[i].min) {
        current = RANKS[i];
        next = RANKS[i + 1] || null;
      }
    }
    return { current, next, count, total: ACHIEVEMENTS.length };
  }

  function formatDate(ts) {
    if (!Number.isFinite(ts) || ts <= 0) return '';
    try {
      const d = new Date(ts);
      const pad = n => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    } catch (e) {
      return '';
    }
  }

  /* ---------- 零卡顿预热复用式 Toast 串行队列 ---------- */
  const toastQueue = [];
  let toastActive = false;
  let toastScheduled = false;
  let toastToken = 0;
  let toastTimer = null;
  let toastExitTimer = null;
  let toastShell = null;

  const CONFETTI_DIRS = [
    [34, -18, 45], [44, 6, 110], [26, 28, 175],
    [-28, -22, 230], [-42, 4, 290], [-22, 26, 340],
  ];

  function ensureToastShell() {
    if (toastShell || typeof document === 'undefined') return toastShell;
    const layer = document.getElementById('ach-toast-layer');
    if (!layer) return null;

    const el = document.createElement('div');
    el.className = 'ach-toast is-idle';
    el.dataset.tier = 'common';

    const confettiWrap = document.createElement('div');
    confettiWrap.className = 'ach-confetti-wrap';
    const confettiNodes = [];
    for (const [cx, cy, cr] of CONFETTI_DIRS) {
      const p = document.createElement('span');
      p.className = 'ach-confetti';
      p.style.setProperty('--cx', `${cx}px`);
      p.style.setProperty('--cy', `${cy}px`);
      p.style.setProperty('--cr', `${cr}deg`);
      confettiWrap.appendChild(p);
      confettiNodes.push(p);
    }

    const sheen = document.createElement('div');
    sheen.className = 'ach-toast-sheen';
    const sheenBar = document.createElement('span');
    sheenBar.className = 'ach-toast-sheen-bar';
    sheen.appendChild(sheenBar);

    const badge = document.createElement('div');
    badge.className = 'ach-toast-badge';
    const front = document.createElement('span');
    front.className = 'ach-badge-front';
    front.textContent = '❓';
    const back = document.createElement('span');
    back.className = 'ach-badge-back';
    back.textContent = '🏆';
    badge.append(front, back);

    const body = document.createElement('div');
    body.className = 'ach-toast-body';
    const topRow = document.createElement('div');
    topRow.className = 'ach-toast-top';
    const tag = document.createElement('span');
    tag.className = 'ach-toast-tag';
    tag.textContent = '🎉 成就';
    const queuePill = document.createElement('span');
    queuePill.className = 'ach-toast-queue hidden';
    topRow.append(tag, queuePill);
    const title = document.createElement('div');
    title.className = 'ach-toast-title';
    title.textContent = '预热';
    body.append(topRow, title);

    el.append(confettiWrap, sheen, badge, body);
    layer.appendChild(el);
    toastShell = { el, badge, front, back, tag, queuePill, title, confettiNodes };
    return toastShell;
  }

  function scheduleDrainToast() {
    if (toastActive || toastScheduled || toastQueue.length === 0) return;
    if (typeof document === 'undefined') { toastQueue.length = 0; return; }
    toastScheduled = true;
    // 放到当前 WebGL 渲染帧之后再触发 DOM 过渡，绝不抢占物理步耗时
    setTimeout(() => {
      toastScheduled = false;
      drainToastQueue();
    }, 0);
  }

  function dismissActiveToast() {
    toastQueue.length = 0;
    toastToken++;
    toastScheduled = false;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (toastExitTimer) { clearTimeout(toastExitTimer); toastExitTimer = null; }
    toastActive = false;
    if (toastShell) {
      toastShell.el.classList.remove('is-show', 'is-leave', 'is-prep');
      toastShell.el.classList.add('is-idle');
    }
  }

  function drainToastQueue() {
    if (typeof document === 'undefined') { toastQueue.length = 0; return; }
    if (toastActive || toastQueue.length === 0) return;
    const overEl = document.getElementById('gameover');
    if (overEl && !overEl.classList.contains('hidden')) {
      // 结算页已有「本局新成就」横条，直接清空浮动队列，避免遮住大标题和按钮
      toastQueue.length = 0;
      return;
    }
    const pauseEl = document.getElementById('pause');
    if (modalOpen || (pauseEl && !pauseEl.classList.contains('hidden'))) {
      if (!toastScheduled) {
        toastScheduled = true;
        setTimeout(() => { toastScheduled = false; drainToastQueue(); }, 500);
      }
      return;
    }
    const shell = ensureToastShell();
    if (!shell) return;

    toastActive = true;
    const token = ++toastToken;
    const ach = toastQueue.shift();
    const remaining = toastQueue.length;
    const tierInfo = TIER_META[ach.tier] || TIER_META.common;

    const colors = ach.tier === 'secret'
      ? ['#c48bff', '#ffcf3f', '#ff7bac', '#8fe8ff']
      : ach.tier === 'legend'
        ? ['#ffcf3f', '#ff7a3c', '#8fe8ff', '#fff6e3']
        : ['#ffcf3f', '#ffe89c', '#5ec8f2', '#ff9fcf'];
    for (let i = 0; i < shell.confettiNodes.length; i++) {
      shell.confettiNodes[i].style.background = colors[i % colors.length];
    }

    shell.el.dataset.tier = ach.tier;
    shell.badge.classList.toggle('is-secret', Boolean(ach.secret));
    shell.back.textContent = ach.icon;
    shell.tag.textContent = `🎉 ${tierInfo.tag}`;
    if (remaining > 0) {
      shell.queuePill.textContent = `+${remaining}`;
      shell.queuePill.classList.remove('hidden');
    } else {
      shell.queuePill.classList.add('hidden');
    }
    shell.title.textContent = ach.name;

    // 重置一次动画态并在下一帧启用 GPU 合成动画，避免强制同步回流（offsetWidth）
    shell.el.classList.remove('is-show', 'is-leave', 'is-idle');
    shell.el.classList.add('is-prep');
    requestAnimationFrame(() => {
      if (token !== toastToken) return;
      shell.el.classList.remove('is-prep');
      shell.el.classList.add('is-show');
    });

    if (typeof AudioSys !== 'undefined' && typeof AudioSys.playAchievement === 'function') {
      AudioSys.playAchievement(ach.tier, { withVoice: true });
    }

    const stayMs = remaining > 0 ? 2500 : 3300;
    toastTimer = setTimeout(() => {
      if (token !== toastToken) return;
      shell.el.classList.remove('is-show');
      shell.el.classList.add('is-leave');
      toastExitTimer = setTimeout(() => {
        if (token !== toastToken) return;
        shell.el.classList.remove('is-leave');
        shell.el.classList.add('is-idle');
        toastActive = false;
        scheduleDrainToast();
      }, 300);
    }, stayMs);
  }

  function unlock(id, snapshot = '') {
    const ach = ACH_BY_ID[id];
    if (!ach || data.unlocked[id]) return false;
    data.unlocked[id] = { at: Date.now(), snapshot: String(snapshot || '').slice(0, 80) };
    if (run.active && !run.newUnlocked.includes(id)) run.newUnlocked.push(id);
    // 异步延迟存盘，绝不在游戏帧内同步阻塞 localStorage
    scheduleSave(true);
    toastQueue.push(ach);
    scheduleDrainToast();
    if (!run.active) syncEntryBadges();
    if (isModalOpen()) renderModalContent();
    return true;
  }

  /* ---------- 玩法事件接入 ---------- */
  function record(event, payload = {}) {
    const s = data.stats;
    switch (event) {
      case 'runStart': {
        run = freshRun();
        run.active = true;
        run.lastTickDist = Math.max(0, Number(payload.distance) || 0);
        return;
      }
      case 'director': {
        if (!run.active) return;
        const EVENT_BITS = {
          parcel_storm: 1, low_gravity: 2, teacher_quiz: 4,
          magnet_tide: 8, neon_rush: 16, bubble_lane: 32,
        };
        const kind = payload.kind;
        if (kind === 'eventComplete') {
          s.dirEventsCompleted += 1;
          const bit = EVENT_BITS[payload.eventId];
          if (bit) s.directorEventMask = (s.directorEventMask || 0) | bit;
          if (Number(payload.startTrackPos) >= 3000) {
            run.dirOverdriveEvents += 1;
            s.bestOverdriveEvents = Math.max(s.bestOverdriveEvents, run.dirOverdriveEvents);
          }
          if (s.dirEventsCompleted >= 1) unlock('dir_first', '自然完成首次街道异变');
          if (s.bestOverdriveEvents >= 2) unlock('dir_overdrive_events', `狂暴区单局完成 ${s.bestOverdriveEvents} 次异变`);
          if (s.directorEventMask === 63) unlock('dir_all_six', '6 种街道异变全部完成');
        } else if (kind === 'parcelSmash') {
          run.dirParcels += 1;
          if (run.dirParcels > s.bestRunParcels) s.bestRunParcels = run.dirParcels;
          if (s.bestRunParcels >= 40) unlock('dir_parcel_40', `单局撞碎 ${s.bestRunParcels} 个软纸箱`);
        } else if (kind === 'quizResult') {
          if (payload.correct) {
            run.quizStreak += 1;
            if (run.quizStreak > s.bestQuizStreak) s.bestQuizStreak = run.quizStreak;
            if (run.quizStreak >= 5) unlock('dir_quiz_streak', `查岗连续答对 ${run.quizStreak} 题`);
          } else {
            run.quizStreak = 0;
          }
        } else if (kind === 'draftPick') {
          run.dirDrafts += 1;
          if (run.dirDrafts > s.bestRunDrafts) s.bestRunDrafts = run.dirDrafts;
          if (s.bestRunDrafts >= 5) unlock('dir_draft_5', `单局完成 ${s.bestRunDrafts} 次祝福三选一`);
        } else if (kind === 'skillUse') {
          run.dirSkills += 1;
          if (run.dirSkills > s.bestRunSkills) s.bestRunSkills = run.dirSkills;
          if (s.bestRunSkills >= 5) unlock('dir_skill_5', `单局释放 ${s.bestRunSkills} 次主动梗技能`);
        } else if (kind === 'evolution') {
          s.evolutionsActivated += 1;
          s.bestEvolutionCount = Math.max(s.bestEvolutionCount, Number(payload.activeCount) || 0);
          unlock('dir_evolve', `累计激活 ${s.evolutionsActivated} 次组合进化`);
          if (s.bestEvolutionCount >= 2) unlock('dir_combo_evolve', `单局同时激活 ${s.bestEvolutionCount} 组组合进化`);
        } else if (kind === 'ghostPass') {
          s.ghostPasses += 1;
          unlock('dir_ghost_pass', `超越最佳影子（累计第 ${s.ghostPasses} 次）`);
        } else {
          return;
        }
        scheduleSave();
        return;
      }
      case 'tick': {
        if (!run.active) return;
        const dist = Math.max(0, Number(payload.distance) || 0);
        const score = Math.floor(dist);
        const delta = Math.max(0, dist - run.lastTickDist);
        run.lastTickDist = dist;
        run.distance = dist;

        if (score > s.bestDistance) { s.bestDistance = score; scheduleSave(); }
        if (score >= 800) unlock('dist_800', `单局狂奔至 ${score} 米`);
        if (score >= 1500) unlock('dist_1500', `单局三区环游达 ${score} 米`);
        if (score >= 2500) unlock('dist_2500', `单局高速长跑至 ${score} 米`);
        if (score >= 4000) unlock('dist_4000', `单局突破 ${score} 米遥遥领先`);
        if (score >= 6000) unlock('dist_6000', `单局封神跑出 ${score} 米`);

        const liveTotalDist = s.totalDistance + score;
        if (liveTotalDist >= 10000) unlock('total_dist_10k', `累计里程突破 ${liveTotalDist} 米`);
        if (liveTotalDist >= 30000) unlock('total_dist_30k', `累计里程突破 ${liveTotalDist} 米`);

        if (run.stumbles === 0) {
          run.cleanDist = dist;
          const clean = Math.floor(run.cleanDist);
          if (clean > s.bestCleanDistance) { s.bestCleanDistance = clean; scheduleSave(); }
          if (clean >= 1000) unlock('no_stumble_1000', `零失误跑至 ${clean} 米`);
          if (clean >= 2200) unlock('no_stumble_2200', `无伤神走位达 ${clean} 米`);
        }

        if (run.coins === 0) {
          if (score > s.bestDietDistance) { s.bestDietDistance = score; scheduleSave(); }
          if (score >= 260) unlock('diet_master', `滴奶未沾硬扛 ${score} 米`);
        }

        if (run.jumps === 0) {
          if (score > s.bestNoJumpDistance) { s.bestNoJumpDistance = score; scheduleSave(); }
          if (score >= 300) unlock('no_jump_300', `全程零跳跃跑过 ${score} 米`);
        }

        if (run.slides === 0) {
          if (score > s.bestNoSlideDistance) { s.bestNoSlideDistance = score; scheduleSave(); }
          if (score >= 500) unlock('no_slide_500', `全程零滑铲跑过 ${score} 米`);
        }

        if (payload.muted && delta > 0) {
          run.silentDist += delta;
          const sd = Math.floor(run.silentDist);
          if (sd > s.bestSilentDistance) { s.bestSilentDistance = sd; scheduleSave(); }
          if (sd >= 600) unlock('silent_ninja', `静音潜行跑过 ${sd} 米`);
        }

        if (payload.tripleBuff) {
          if (!data.unlocked.triple_buff) {
            s.tripleBuffs += 1;
            unlock('triple_buff', `在 ${score} 米处三神装同框生效`);
          }
        }
        return;
      }
      case 'jump': {
        if (!run.active) return;
        run.jumps += 1;
        return;
      }
      case 'slide': {
        if (!run.active) return;
        run.slides += 1;
        if (payload.airSlam) {
          s.totalAirSlams += 1;
          scheduleSave();
          if (s.totalAirSlams >= 30) unlock('air_slam_30', `累计施展 ${s.totalAirSlams} 次凌空急坠滑铲`);
        }
        return;
      }
      case 'coin': {
        if (!run.active) return;
        const amount = Math.max(1, Number(payload.amount) || 1);
        run.coins += amount;
        s.totalCoins += amount;
        if (run.coins > s.bestRunCoins) s.bestRunCoins = run.coins;
        if (payload.fromMagnet) {
          s.totalMagnetPulls += 1;
          if (s.totalMagnetPulls >= 120) unlock('sheep_magnet_120', `磁吸小羊已吸来 ${s.totalMagnetPulls} 份补给`);
          if (s.totalMagnetPulls >= 400) unlock('sheep_magnet_400', `磁吸小羊累计吸来 ${s.totalMagnetPulls} 份补给`);
        }
        scheduleSave();
        if (run.coins >= 150) unlock('coins_150', `单局豪饮 ${run.coins} 奶币`);
        if (run.coins >= 350) unlock('coins_350', `单局扫荡 ${run.coins} 奶币`);
        if (run.coins >= 600) unlock('coins_600', `单局暴富达 ${run.coins} 奶币`);
        if (s.totalCoins >= 1500) unlock('total_coins_1500', `累计存满 ${s.totalCoins} 奶币`);
        if (s.totalCoins >= 5000) unlock('total_coins_5000', `累计资产突破 ${s.totalCoins} 奶币`);
        return;
      }
      case 'powder': {
        if (!run.active) return;
        const amount = Math.max(1, Number(payload.amount) || 5);
        run.coins += amount;
        s.totalCoins += amount;
        if (run.coins > s.bestRunCoins) s.bestRunCoins = run.coins;
        run.flightPowder += 1;
        if (run.flightPowder > s.bestFlightPowder) s.bestFlightPowder = run.flightPowder;
        if (payload.fromMagnet) {
          s.totalMagnetPulls += 1;
          if (s.totalMagnetPulls >= 120) unlock('sheep_magnet_120', `磁吸小羊已吸来 ${s.totalMagnetPulls} 份补给`);
          if (s.totalMagnetPulls >= 400) unlock('sheep_magnet_400', `磁吸小羊累计吸来 ${s.totalMagnetPulls} 份补给`);
        }
        scheduleSave();
        if (run.flightPowder >= 5) unlock('powder_haul_5', `单次火箭飞行揽获 ${run.flightPowder} 罐金装奶粉`);
        if (run.flightPowder >= 7) unlock('powder_haul_7', `单次火箭满载 ${run.flightPowder} 罐金装奶粉`);
        if (run.coins >= 150) unlock('coins_150', `单局豪饮 ${run.coins} 奶币`);
        if (run.coins >= 350) unlock('coins_350', `单局扫荡 ${run.coins} 奶币`);
        if (run.coins >= 600) unlock('coins_600', `单局暴富达 ${run.coins} 奶币`);
        if (s.totalCoins >= 1500) unlock('total_coins_1500', `累计存满 ${s.totalCoins} 奶币`);
        if (s.totalCoins >= 5000) unlock('total_coins_5000', `累计资产突破 ${s.totalCoins} 奶币`);
        return;
      }
      case 'meme': {
        if (!run.active) return;
        const amount = Math.max(1, Number(payload.amount) || 5);
        run.coins += amount;
        s.totalCoins += amount;
        if (run.coins > s.bestRunCoins) s.bestRunCoins = run.coins;
        s.totalMemes += 1;
        scheduleSave();
        if (s.totalMemes >= 5) unlock('jntm_5', `累计丝滑接住 ${s.totalMemes} 颗背带篮球`);
        if (run.coins >= 150) unlock('coins_150', `单局豪饮 ${run.coins} 奶币`);
        if (run.coins >= 350) unlock('coins_350', `单局扫荡 ${run.coins} 奶币`);
        if (run.coins >= 600) unlock('coins_600', `单局暴富达 ${run.coins} 奶币`);
        if (s.totalCoins >= 1500) unlock('total_coins_1500', `累计存满 ${s.totalCoins} 奶币`);
        if (s.totalCoins >= 5000) unlock('total_coins_5000', `累计资产突破 ${s.totalCoins} 奶币`);
        return;
      }
      case 'power': {
        if (!run.active) return;
        if (payload.type === 'sprint') {
          run.flightPowder = 0;
          run.roofChain = 0;
          run.lastTruck = null;
          s.totalRockets += 1;
          scheduleSave();
          if (s.totalRockets >= 5) unlock('rocket_5', `累计完成第 ${s.totalRockets} 次高空试飞`);
          if (s.totalRockets >= 15) unlock('rocket_15', `累计第 ${s.totalRockets} 次火箭升空巡航`);
        } else if (payload.type === 'shield') {
          const stack = Math.max(1, Number(payload.stack) || 1);
          if (stack > s.maxShieldStack) { s.maxShieldStack = stack; scheduleSave(); }
          if (stack >= 4) unlock('shield_stack_4', `同时叠加 ${stack} 层相信光盾`);
          if (stack >= 7) unlock('shield_stack_7', `同时叠加 ${stack} 层神盾闪耀全场`);
        }
        if (payload.tripleBuff && !data.unlocked.triple_buff) {
          s.tripleBuffs += 1;
          unlock('triple_buff', `在 ${Math.floor(run.distance)} 米处三神装同框生效`);
        }
        return;
      }
      case 'elbow': {
        if (!run.active) return;
        s.totalElbows += 1;
        run.runElbows += 1;
        if (run.runElbows > s.bestRunElbows) s.bestRunElbows = run.runElbows;
        if (payload.type === 'thanos') {
          s.totalThanosElbows += 1;
          if (s.totalThanosElbows >= 3) unlock('elbow_thanos_3', `累计第 ${s.totalThanosElbows} 次正面肘飞灭霸`);
        }
        if (payload.isTruck) {
          s.totalTruckElbows += 1;
          if (s.totalTruckElbows >= 15) unlock('elbow_truck_15', `累计徒手肘飞 ${s.totalTruckElbows} 辆大货车`);
        }
        scheduleSave();
        if (s.totalElbows >= 10) unlock('elbow_10', `累计肘飞 ${s.totalElbows} 个障碍物`);
        if (s.totalElbows >= 40) unlock('elbow_40', `累计肘飞 ${s.totalElbows} 个障碍物`);
        if (s.totalElbows >= 100) unlock('elbow_100', `百肘达成，累计清障 ${s.totalElbows} 次`);
        if (run.runElbows >= 8) unlock('elbow_run_8', `单局一路横推肘飞 ${run.runElbows} 个障碍`);
        return;
      }
      case 'bingSlide': {
        if (!run.active) return;
        s.totalBingSlides += 1;
        scheduleSave();
        if (s.totalBingSlides >= 20) unlock('bing_slider_20', `累计丝滑钻过 ${s.totalBingSlides} 个大画饼`);
        return;
      }
      case 'roofLand': {
        if (!run.active || !payload.truck) return;
        if (payload.truck !== run.lastTruck) {
          run.lastTruck = payload.truck;
          run.roofChain += 1;
          run.runRoofs += 1;
          s.totalRoofs += 1;
          if (run.roofChain > s.maxRoofChain) s.maxRoofChain = run.roofChain;
          if (run.runRoofs > s.bestRunRoofs) s.bestRunRoofs = run.runRoofs;
          scheduleSave();
          if (run.roofChain >= 3) unlock('roof_chain_3', `不落地连续飞跃 ${run.roofChain} 辆货车`);
          if (run.runRoofs >= 12) unlock('roof_run_12', `单局累计踩上 ${run.runRoofs} 辆货车车顶`);
          if (s.totalRoofs >= 60) unlock('roof_total_60', `累计质检 ${s.totalRoofs} 辆货车车顶`);
        }
        return;
      }
      case 'roofReset': {
        if (!run.active) return;
        run.lastTruck = null;
        run.roofChain = 0;
        return;
      }
      case 'stumble': {
        if (!run.active) return;
        run.stumbles += 1;
        if (payload.type === 'phone' || payload.type === 'alarm') {
          s.totalTechHits += 1;
          scheduleSave();
          if (s.totalTechHits >= 8) unlock('hit_tech_8', `第 ${s.totalTechHits} 次被手机/早八闹钟精准制裁`);
        }
        return;
      }
      case 'stumbleEscaped': {
        if (!run.active) return;
        s.totalEscapes += 1;
        scheduleSave();
        if (s.totalEscapes >= 5) unlock('escape_5', `第 ${s.totalEscapes} 次从豆包老师眼皮下丝血逃脱`);
        if (s.totalEscapes >= 15) unlock('escape_15', `累计 ${s.totalEscapes} 次惊险甩开贴身追捕`);
        return;
      }
      case 'laneMove': {
        if (!run.active) return;
        const now = Number.isFinite(payload.now) ? payload.now
          : (typeof performance !== 'undefined' ? performance.now() : Date.now());
        run.laneTimes.push(now);
        const cutoff = now - 5000;
        while (run.laneTimes.length > 0 && run.laneTimes[0] < cutoff) run.laneTimes.shift();
        if (run.laneTimes.length > s.maxLaneBurst) { s.maxLaneBurst = run.laneTimes.length; scheduleSave(); }
        if (run.laneTimes.length >= 18) unlock('lane_dancer', `5 秒内狂按 ${run.laneTimes.length} 次闪身步`);
        return;
      }
      case 'pause': {
        if (!run.active) return;
        run.pauses += 1;
        if (run.pauses > s.maxRunPauses) { s.maxRunPauses = run.pauses; scheduleSave(); }
        if (run.pauses >= 5) unlock('pause_slacker', `单局战术暂停达 ${run.pauses} 次`);
        syncEntryBadges();
        return;
      }
      case 'skipCutscene': {
        s.totalSkips += 1;
        scheduleSave();
        if (s.totalSkips >= 10) unlock('skip_cutscene_10', `累计一键快进过场 ${s.totalSkips} 次`);
        return;
      }
      case 'runAbort': {
        if (run.active) { run.active = false; if (dirty) saveNow(); }
        syncEntryBadges();
        return;
      }
      case 'runEnd': {
        if (!run.active) return;
        const finalDist = Math.max(0, Math.floor(Number(payload.distance) || run.distance));
        const finalCoins = Math.max(0, Math.floor(Number(payload.coins) || run.coins));
        const caught = payload.caught !== false;

        s.totalRuns += 1;
        s.totalDistance += finalDist;
        if (finalDist > s.bestDistance) s.bestDistance = finalDist;
        if (finalCoins > s.bestRunCoins) s.bestRunCoins = finalCoins;
        if (caught) s.totalCatches += 1;

        if (payload.isRecord && finalDist > 0) {
          s.totalRecords += 1;
          if (s.totalRecords >= 5) unlock('new_record_5', `第 ${s.totalRecords} 次刷新个人最佳（${finalDist} 米）`);
        }

        if (payload.hitType === 'phone' || payload.hitType === 'alarm') {
          s.totalTechHits += 1;
          if (s.totalTechHits >= 8) unlock('hit_tech_8', `第 ${s.totalTechHits} 次被手机/早八闹钟精准制裁`);
        }

        if (s.totalRuns >= 5) unlock('runs_5', `完成第 ${s.totalRuns} 局逃学实战`);
        if (s.totalRuns >= 25) unlock('runs_25', `累计完成 ${s.totalRuns} 局高强度跑酷`);
        if (s.totalDistance >= 10000) unlock('total_dist_10k', `累计跑酷里程突破 ${s.totalDistance} 米`);
        if (s.totalDistance >= 30000) unlock('total_dist_30k', `累计跑酷里程突破 ${s.totalDistance} 米`);
        if (caught && s.totalCatches >= 10) unlock('caught_10', `第 ${s.totalCatches} 次被拎去办公室补作业`);
        if (caught && finalDist <= 35) {
          s.speedrunRips += 1;
          unlock('speedrun_rip', `仅跑 ${finalDist} 米便光速自首`);
        }

        dismissActiveToast();
        run.active = false;
        saveNow();
        renderGameOverStrip();
        syncEntryBadges();
        return;
      }
    }
  }

  /* ---------- UI 同步：首页 / 暂停 / 结算入口 ---------- */
  function syncEntryBadges() {
    if (typeof document === 'undefined') return;
    const info = getRank();
    const menuCount = document.getElementById('ach-menu-count');
    const menuRank = document.getElementById('ach-menu-rank');
    if (menuCount) menuCount.textContent = `${info.count}/${info.total}`;
    if (menuRank) menuRank.textContent = `${info.current.icon} ${info.current.title}`;

    const pauseCount = document.getElementById('ach-pause-count');
    if (pauseCount) pauseCount.textContent = `${info.count}/${info.total}`;

    const overCount = document.getElementById('ach-over-count');
    if (overCount) overCount.textContent = `${info.count}/${info.total}`;
  }

  function renderGameOverStrip() {
    if (typeof document === 'undefined') return;
    const strip = document.getElementById('over-ach-strip');
    const list = document.getElementById('over-ach-list');
    if (!strip || !list) return;
    if (!run.newUnlocked.length) {
      strip.classList.add('hidden');
      list.classList.remove('is-scroll');
      list.replaceChildren();
      return;
    }
    const scrollable = run.newUnlocked.length > 3;
    const head = strip.querySelector('.over-ach-head');
    if (head) {
      head.textContent = scrollable
        ? `🏆 本局新成就 (${run.newUnlocked.length})`
        : '🏆 本局新成就';
    }
    strip.classList.remove('hidden');
    list.classList.toggle('is-scroll', scrollable);
    list.replaceChildren();
    for (const id of run.newUnlocked) {
      const ach = ACH_BY_ID[id];
      if (!ach) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'over-ach-pill';
      btn.dataset.tier = ach.tier;
      btn.title = ach.name;
      const ic = document.createElement('span');
      ic.className = 'over-ach-ic';
      ic.textContent = ach.icon;
      const nm = document.createElement('span');
      nm.textContent = ach.name;
      btn.append(ic, nm);
      btn.addEventListener('click', () => openDetail(id, btn));
      list.appendChild(btn);
    }
    list.scrollLeft = 0;
  }

  /* ---------- 成就图鉴弹窗 + 详情勋章卡 ---------- */
  let modalOpen = false;
  let activeCategory = 'all';
  let activeDetailId = null;
  let returnFocusEl = null;
  let detailReturnFocusEl = null;
  let resetConfirmTimer = null;
  let resetArmed = false;

  function isModalOpen() { return modalOpen || Boolean(activeDetailId); }
  function isDetailOpen() { return Boolean(activeDetailId); }

  function renderModalContent() {
    if (typeof document === 'undefined') return;
    const rankBox = document.getElementById('ach-rank-card');
    const tabsEl = document.getElementById('ach-tabs');
    const gridEl = document.getElementById('ach-grid');
    const statsEl = document.getElementById('ach-lifetime-stats');
    if (!rankBox || !tabsEl || !gridEl) return;

    const info = getRank();
    const pct = Math.round((info.count / info.total) * 100);
    const nextCopy = info.next
      ? `距下级差 ${info.next.min - info.count} 个`
      : '已满级';

    rankBox.replaceChildren();
    const rIcon = document.createElement('div');
    rIcon.className = 'ach-rank-icon';
    rIcon.textContent = info.current.icon;
    const rMain = document.createElement('div');
    rMain.className = 'ach-rank-main';
    const rHead = document.createElement('div');
    rHead.className = 'ach-rank-head';
    const rTitle = document.createElement('strong');
    rTitle.textContent = info.current.title;
    const rCount = document.createElement('span');
    rCount.className = 'ach-rank-count';
    rCount.textContent = `${info.count} / ${info.total}`;
    rHead.append(rTitle, rCount);
    const rDesc = document.createElement('div');
    rDesc.className = 'ach-rank-desc';
    rDesc.textContent = nextCopy;
    const rBar = document.createElement('div');
    rBar.className = 'ach-rank-bar';
    const rFill = document.createElement('span');
    rFill.style.width = `${pct}%`;
    rBar.appendChild(rFill);
    rMain.append(rHead, rDesc, rBar);
    rankBox.append(rIcon, rMain);

    if (statsEl) {
      const s = data.stats;
      const items = [
        ['累计里程', `${s.totalDistance}米`],
        ['累计奶瓶', `${s.totalCoins}`],
        ['最高单局', `${s.bestDistance}米`],
        ['局数', `${s.totalRuns}`],
      ];
      statsEl.replaceChildren();
      for (const [k, v] of items) {
        const chip = document.createElement('div');
        chip.className = 'ach-stat-chip';
        const kb = document.createElement('small'); kb.textContent = k;
        const vb = document.createElement('b'); vb.textContent = v;
        chip.append(kb, vb);
        statsEl.appendChild(chip);
      }
    }

    tabsEl.replaceChildren();
    for (const cat of CATEGORIES) {
      const list = cat.id === 'all' ? ACHIEVEMENTS : ACHIEVEMENTS.filter(a => a.cat === cat.id);
      const done = list.filter(a => Boolean(data.unlocked[a.id])).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ach-tab' + (activeCategory === cat.id ? ' active' : '');
      btn.setAttribute('aria-selected', activeCategory === cat.id ? 'true' : 'false');
      btn.textContent = `${cat.icon} ${cat.label} ${done}/${list.length}`;
      btn.addEventListener('click', () => {
        activeCategory = cat.id;
        if (typeof AudioSys !== 'undefined') AudioSys.click();
        renderModalContent();
      });
      tabsEl.appendChild(btn);
    }

    const filtered = activeCategory === 'all'
      ? ACHIEVEMENTS
      : ACHIEVEMENTS.filter(a => a.cat === activeCategory);
    const ordered = filtered.slice().sort((a, b) => {
      const ua = data.unlocked[a.id] ? 1 : 0;
      const ub = data.unlocked[b.id] ? 1 : 0;
      return ub - ua;
    });

    const frag = document.createDocumentFragment();
    for (const ach of ordered) {
      const rec = data.unlocked[ach.id];
      const unlockedState = Boolean(rec);
      const hiddenLocked = Boolean(ach.secret && !unlockedState);
      const curRaw = Math.max(0, Math.floor(ach.progress(data.stats) || 0));
      const cur = Math.min(ach.goal, unlockedState ? ach.goal : curRaw);
      const progPct = Math.min(100, Math.round((cur / ach.goal) * 100));

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `ach-card ${unlockedState ? 'unlocked' : 'locked'}${hiddenLocked ? ' secret-locked' : ''}`;
      card.dataset.tier = ach.tier;
      card.style.cursor = 'pointer';

      const iconWrap = document.createElement('div');
      iconWrap.className = 'ach-card-icon';
      iconWrap.textContent = hiddenLocked ? '❓' : ach.icon;

      const content = document.createElement('div');
      content.className = 'ach-card-body';

      const head = document.createElement('div');
      head.className = 'ach-card-head';
      const title = document.createElement('h3');
      title.textContent = hiddenLocked ? '??? 隐藏彩蛋' : ach.name;
      const badge = document.createElement('span');
      badge.className = 'ach-tier-pill';
      badge.dataset.tier = ach.tier;
      badge.textContent = (TIER_META[ach.tier] || TIER_META.common).tag;
      head.append(title, badge);

      const cond = document.createElement('p');
      cond.className = 'ach-card-cond';
      cond.textContent = hiddenLocked ? ach.hint : ach.condText;

      content.append(head, cond);

      if (unlockedState) {
        const foot = document.createElement('div');
        foot.className = 'ach-card-foot';
        const statusEl = document.createElement('span');
        statusEl.className = 'ach-card-time';
        statusEl.textContent = '✓ 已解锁';
        foot.appendChild(statusEl);
        content.appendChild(foot);
      } else if (!hiddenLocked) {
        const progWrap = document.createElement('div');
        progWrap.className = 'ach-card-prog';
        const track = document.createElement('div');
        track.className = 'ach-prog-track';
        const fill = document.createElement('span');
        fill.style.width = `${progPct}%`;
        track.appendChild(fill);
        const num = document.createElement('span');
        num.className = 'ach-prog-num';
        num.textContent = `${cur}/${ach.goal}${ach.unit}`;
        progWrap.append(track, num);
        content.appendChild(progWrap);
      }

      card.addEventListener('click', () => openDetail(ach.id, card));
      card.append(iconWrap, content);
      frag.appendChild(card);
    }
    gridEl.replaceChildren(frag);
  }

  function openDetail(id, triggerEl = null) {
    if (typeof document === 'undefined') return;
    const ach = ACH_BY_ID[id];
    const sheet = document.getElementById('ach-detail');
    if (!ach || !sheet) return;
    const rec = data.unlocked[id];
    const unlockedState = Boolean(rec);
    const hiddenLocked = Boolean(ach.secret && !unlockedState);
    detailReturnFocusEl = triggerEl || document.activeElement;
    activeDetailId = id;

    const card = sheet.querySelector('.ach-detail-card');
    if (card) card.dataset.tier = ach.tier;
    const iconEl = document.getElementById('ach-detail-icon');
    const tierEl = document.getElementById('ach-detail-tier');
    const titleEl = document.getElementById('ach-detail-title');
    const condEl = document.getElementById('ach-detail-cond');
    const snapEl = document.getElementById('ach-detail-snap');
    const storyEl = document.getElementById('ach-detail-story');
    const noteEl = document.getElementById('ach-detail-note');
    const metaEl = document.getElementById('ach-detail-meta');
    const replayBtn = document.getElementById('btn-ach-replay');

    const curRaw = Math.max(0, Math.floor(ach.progress(data.stats) || 0));
    const cur = Math.min(ach.goal, unlockedState ? ach.goal : curRaw);
    if (iconEl) {
      iconEl.textContent = hiddenLocked ? '❓' : ach.icon;
      iconEl.classList.remove('pop');
      requestAnimationFrame(() => iconEl.classList.add('pop'));
    }
    if (tierEl) {
      tierEl.dataset.tier = ach.tier;
      tierEl.textContent = (TIER_META[ach.tier] || TIER_META.common).label;
    }
    if (titleEl) titleEl.textContent = hiddenLocked ? '??? 隐藏彩蛋' : ach.name;
    if (condEl) condEl.textContent = hiddenLocked ? ach.hint : ach.condText;
    if (snapEl) {
      snapEl.textContent = unlockedState
        ? '已达成'
        : hiddenLocked ? '未解锁' : `当前：${cur} / ${ach.goal} ${ach.unit}`;
    }
    if (storyEl) storyEl.textContent = hiddenLocked ? '解锁后揭晓完整档案。' : ach.detail;
    if (noteEl) noteEl.textContent = hiddenLocked ? '「触发了再来找老师领评语！」' : ach.teacherNote;
    if (metaEl) {
      if (unlockedState) {
        const dateStr = formatDate(rec.at);
        metaEl.textContent = dateStr ? `${dateStr} 解锁` : '已解锁';
      } else {
        metaEl.textContent = hiddenLocked ? '隐藏彩蛋 · 未解锁' : '尚未解锁';
      }
    }
    if (replayBtn) replayBtn.classList.toggle('hidden', !unlockedState);

    sheet.classList.remove('hidden');
    if (typeof AudioSys !== 'undefined') AudioSys.click();
    const closeBtn = document.getElementById('btn-ach-detail-close');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeDetail() {
    if (typeof document === 'undefined') return;
    const sheet = document.getElementById('ach-detail');
    if (sheet) sheet.classList.add('hidden');
    const wasOpen = Boolean(activeDetailId);
    activeDetailId = null;
    if (wasOpen && detailReturnFocusEl && typeof detailReturnFocusEl.focus === 'function') {
      try { detailReturnFocusEl.focus({ preventScroll: true }); } catch (e) {}
    }
    detailReturnFocusEl = null;
  }

  function disarmReset() {
    resetArmed = false;
    if (resetConfirmTimer) { clearTimeout(resetConfirmTimer); resetConfirmTimer = null; }
    const btn = typeof document !== 'undefined' ? document.getElementById('btn-ach-reset') : null;
    if (btn) {
      btn.textContent = '重置数据';
      btn.classList.remove('armed');
    }
  }

  function openModal(triggerEl = null, focusAchId = null) {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('ach-modal');
    if (!modal) return;
    returnFocusEl = triggerEl || document.activeElement;
    modalOpen = true;
    disarmReset();
    renderModalContent();
    modal.classList.remove('hidden');
    if (typeof AudioSys !== 'undefined') AudioSys.click();
    if (focusAchId && ACH_BY_ID[focusAchId]) {
      openDetail(focusAchId);
    } else {
      closeDetail();
      const dialog = modal.querySelector('.ach-dialog');
      if (dialog) dialog.focus({ preventScroll: true });
    }
  }

  function closeModal() {
    if (typeof document === 'undefined') return;
    closeDetail();
    disarmReset();
    const modal = document.getElementById('ach-modal');
    if (modal) modal.classList.add('hidden');
    modalOpen = false;
    if (returnFocusEl && typeof returnFocusEl.focus === 'function') {
      try { returnFocusEl.focus({ preventScroll: true }); } catch (e) {}
    }
    returnFocusEl = null;
  }

  function handleEscape() {
    if (isDetailOpen()) { closeDetail(); return true; }
    if (modalOpen) { closeModal(); return true; }
    return false;
  }

  function resetAll() {
    data = { version: STORAGE_VERSION, unlocked: Object.create(null), stats: defaultStats() };
    run = freshRun();
    toastQueue.length = 0;
    toastToken++;
    toastScheduled = false;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (toastExitTimer) { clearTimeout(toastExitTimer); toastExitTimer = null; }
    toastActive = false;
    if (toastShell) {
      toastShell.el.classList.remove('is-show', 'is-leave', 'is-prep');
      toastShell.el.classList.add('is-idle');
    }
    safeStorage.remove(STORAGE_KEY);
    closeDetail();
    disarmReset();
    syncEntryBadges();
    renderGameOverStrip();
    if (modalOpen) renderModalContent();
  }

  function bindUI() {
    if (typeof document === 'undefined') return;
    // 启动阶段即预建并预热 Toast 复用壳，避免首次解锁成就时现场建 DOM 和上传 Emoji 纹理导致掉帧
    ensureToastShell();

    const bindOpen = id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => openModal(el));
    };
    bindOpen('btn-ach-menu');
    bindOpen('btn-ach-pause');
    bindOpen('btn-ach-over');

    const closeBtn = document.getElementById('btn-ach-close');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    const modal = document.getElementById('ach-modal');
    if (modal) {
      modal.addEventListener('click', e => {
        if (e.target === modal) closeModal();
      });
    }

    const detail = document.getElementById('ach-detail');
    if (detail) {
      detail.addEventListener('click', e => {
        if (e.target === detail) closeDetail();
      });
    }
    const detailClose = document.getElementById('btn-ach-detail-close');
    if (detailClose) detailClose.addEventListener('click', closeDetail);

    const overAchList = document.getElementById('over-ach-list');
    if (overAchList) {
      overAchList.addEventListener('wheel', e => {
        if (overAchList.scrollWidth <= overAchList.clientWidth) return;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta !== 0) {
          e.preventDefault();
          overAchList.scrollLeft += delta;
        }
      }, { passive: false });
    }

    const replayBtn = document.getElementById('btn-ach-replay');
    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        const ach = activeDetailId ? ACH_BY_ID[activeDetailId] : null;
        if (!ach || !data.unlocked[activeDetailId]) return;
        const iconEl = document.getElementById('ach-detail-icon');
        if (iconEl) {
          iconEl.classList.remove('pop');
          requestAnimationFrame(() => iconEl.classList.add('pop'));
        }
        if (typeof AudioSys !== 'undefined' && typeof AudioSys.playAchievement === 'function') {
          AudioSys.playAchievement(ach.tier, { withVoice: true, force: true });
        }
      });
    }

    const resetBtn = document.getElementById('btn-ach-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (!resetArmed) {
          resetArmed = true;
          resetBtn.textContent = '再点确认重置';
          resetBtn.classList.add('armed');
          if (typeof AudioSys !== 'undefined') AudioSys.click();
          resetConfirmTimer = setTimeout(disarmReset, 3500);
          return;
        }
        resetAll();
        if (typeof AudioSys !== 'undefined') AudioSys.click();
      });
    }

    window.addEventListener('keydown', e => {
      if (!isModalOpen()) return;
      if (e.key === 'Escape' && !document.documentElement.classList.contains('game-mounted')) {
        e.preventDefault();
        handleEscape();
      }
    });

    // 页面隐藏/关闭时安全刷盘，确保延迟写盘不丢任何进度
    const flushIfDirty = () => { flushSave(); };
    window.addEventListener('pagehide', flushIfDirty);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushIfDirty(); });

    syncEntryBadges();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindUI, { once: true });
    } else {
      bindUI();
    }
  }

  return {
    ACHIEVEMENTS,
    CATEGORIES,
    RANKS,
    record,
    openModal,
    closeModal,
    openDetail,
    closeDetail,
    isModalOpen,
    isDetailOpen,
    handleEscape,
    flushSave,
    prepareForExternalReplace,
    setSaveSuppressed,
    getRank,
    resetAll,
    syncEntryBadges,
    getState: () => ({
      unlocked: Object.assign({}, data.unlocked),
      stats: Object.assign({}, data.stats),
      newUnlocked: run.newUnlocked.slice(),
    }),
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AchievementSys;
}
