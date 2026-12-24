"""译成中文时，数字改没改。

NUMBERS、MISSED、BLOCKED 是没看过代码的人写的对照句，全是编的。2026-12-23 规则写好以后才拿来盲测，第一次的结果：
正确 174 句误拦 14（其中 5 句是原来那条规则拦的），改错 172 句拦下 145；只有原来那条规则时，改错的一句也拦不下。
照着结果补过规则，这份语料从此不再是盲的，下次要另写。
"""
import random

import pytest

from app.comments import implausible_reason
from app.number_match import numbers_mismatch
from app.translator import looks_fabricated

# (原文, 中文译文, 数字对不对)
NUMBERS = [
    ("Llévate tres cremas por veinte dólares, mi gente.", "家人们，三瓶面霜只要20美元。", True),
    ("¿Cuánto cuesta el de 2?", "两个装的多少钱？", True),
    ("Quedan solo 2 en color negro.", "黑色只剩两件了。", True),
    ("Somos doscientos conectados ahora mismo, gracias por acompañarme.", "现在有两百人在线，谢谢大家陪着我。", True),
    ("El segundo que te lleves sale a mitad de precio.", "第二件半价。", True),
    ("Hoy tenemos 30% de descuento en todos los sets de brochas.", "今天所有化妆刷套装一律七折。", True),
    ("Todo lo que ves en esta mesa está con 50% de descuento.", "这张桌上你看到的东西全部五折。", True),
    ("Las sandalias van con 20% menos solo por esta noche.", "这双凉鞋只限今晚打八折。", True),
    ("Aprovechen, 10% de descuento pagando hoy.", "今天付款打九折，抓紧啦。", True),
    ("Los perfumes grandes tienen 40% off hasta que se acaben.", "大瓶香水六折，卖完为止。", True),
    ("Liquidación: 70% de descuento en ropa de invierno.", "清仓啦：冬装全部三折。", True),
    ("Con el cupón te queda 15% más barato todavía.", "用券还能再打八五折。", True),
    ("Los relojes están al 25% de descuento, amigas.", "姐妹们，手表现在七五折。", True),
    ("¡2x1 en labiales! Te llevas dos y pagas uno.", "口红买一送一！拿两支只付一支的钱。", True),
    ("Hoy es 3x2 en medias, no se lo pierdan.", "今天袜子买二送一，别错过。", True),
    ("En las mascarillas lleva 3 paga 2.", "面膜拿三件只付两件的钱。", True),
    ("Compra 1 y te regalo otro igualito.", "买一送一，送的跟你买的一模一样。", True),
    ("El envío sale 5 99 para todo el país.", "全国运费5.99。", True),
    ("Este juego de sábanas te queda en mil 500 pesos.", "这套床单算下来1500比索。", True),
    ("Son 19 99 y ya incluye los impuestos.", "19块99，含税了。", True),
    ("Precio de locura: $9.99 el par.", "疯狂价：一双9块9毛9。", True),
    ("La esponja está a 9.90, baratísima.", "美妆蛋9块9，超便宜。", True),
    ("La freidora de aire hoy queda en 99.90 dólares.", "空气炸锅今天99块9美元。", True),
    ("Solo cincuenta centavos más y te llevas el estuche.", "只要多加5毛钱，收纳盒就带走。", True),
    ("Por 12.50 te llevas la toalla grande.", "12块5就能把大浴巾带回家。", True),
    ("El total con envío son veintiocho dólares.", "加上运费一共28美元。", True),
    ("Les dejo la chamarra en veinticinco, ni un peso más.", "外套给你们二十五，一分不加。", True),
    ("Antes costaba mil quinientos y hoy está en novecientos.", "原价一千五，今天九百。", True),
    ("Ya vendimos tres mil unidades de este sérum.", "这款精华已经卖出3000瓶了。", True),
    ("Esa bocina la tenemos en 15 mil pesos colombianos.", "那个音箱15000哥伦比亚比索。", True),
    ("Tenemos más de 2 millones de seguidores en total.", "我们总粉丝超过两百万。", True),
    ("El video pasó el millón y medio de vistas.", "那条视频播放量过了150万。", True),
    ("Somos 45 mil en la página, qué locura.", "主页已经有4万5千人了，太疯狂了。", True),
    ("Se han vendido 120 mil piezas este año.", "今年已经卖了12万件。", True),
    ("La fábrica produce medio millón de cepillos al mes.", "工厂每个月生产50万把牙刷。", True),
    ("Un millón de gracias por estar aquí.", "万分感谢大家能来。", True),
    ("Cuarenta y tantas personas ya tienen el carrito lleno.", "四十多个人购物车都装满了。", True),
    ("Vienen como unos 20 colores distintos.", "大概有二十来种颜色。", True),
    ("Pesa unos 3 kilos más o menos.", "大约3公斤左右。", True),
    ("Me quedan poquitas, unas cinco o seis nada más.", "剩得不多了，也就五六个。", True),
    ("Hay cientos de modelos para escoger.", "有几百种款式可以挑。", True),
    ("Te dura entre 8 y 10 horas sin retocar.", "能撑八到十个小时不用补妆。", True),
    ("Para niñas de 4 a 6 años.", "适合四到六岁的小女孩。", True),
    ("Empezamos a las 8 de la noche.", "我们晚上8点开播。", True),
    ("Mañana el vivo arranca a las 8:30 de la noche.", "明天晚上八点半开播。", True),
    ("El cupón vence a las 12 de la noche.", "优惠券半夜12点到期。", True),
    ("La oferta relámpago es a las 3 de la tarde.", "闪购下午三点开始。", True),
    ("Me conecto a las 7 de la mañana los sábados.", "每周六早上7点我上线。", True),
    ("Nos vemos a las 9 de la noche.", "咱们21点见。", True),
    ("A las diez y cuarto sacamos la sorpresa.", "十点一刻放惊喜。", True),
    ("A las 6 menos 15 cierro los pedidos.", "我五点四十五截单。", True),
    ("El paquete sale el 15 de enero.", "包裹1月15号发出。", True),
    ("La promo termina el 3 de marzo.", "活动三月三日结束。", True),
    ("El martes a las 5 sacamos la colección nueva.", "周二5点我们上新系列。", True),
    ("Abrimos de lunes a sábado.", "我们周一到周六营业。", True),
    ("Este diseño está inspirado en los años 90.", "这个设计灵感来自九十年代。", True),
    ("La moda del 2000 regresó con todo.", "2000年代的潮流又杀回来了。", True),
    ("Somos una tienda familiar desde 2015.", "我们从2015年起就是家庭小店。", True),
    ("Aplícalo y déjalo actuar media hora.", "抹上以后敷30分钟。", True),
    ("El envío express llega en 2 horas y media.", "加急配送两个半小时到。", True),
    ("Pide media docena y te hago precio.", "拿半打我给你优惠。", True),
    ("La docena de ligas te sale en 4 dólares.", "12根发圈只要4美元。", True),
    ("Una docena de rosas eternas por 18.", "一打永生花18块。", True),
    ("Cada caja trae dos docenas de cápsulas.", "每盒装24颗胶囊。", True),
    ("Se vendió la mitad del inventario en 10 minutos.", "十分钟就卖掉了一半库存。", True),
    ("Un cuarto de cucharadita es suficiente.", "四分之一茶匙就够了。", True),
    ("Tres cuartas partes del frasco te duran un mes.", "四分之三瓶就能用一个月。", True),
    ("La faja reduce un tercio la presión en la espalda.", "这款护腰能减轻三分之一的背部压力。", True),
    ("En 15 días ya ves el cambio en tu piel.", "两周皮肤就能看出变化。", True),
    ("Tienes 15 días para devolverlo.", "15天内可以退货。", True),
    ("El pedido tarda 7 días en llegar.", "订单一个星期到货。", True),
    ("La garantía es de 24 meses.", "保修两年。", True),
    ("Un frasco te alcanza para 90 días.", "一瓶够用三个月。", True),
    ("Cocina el arroz en solo 120 segundos.", "两分钟就能把米饭做好。", True),
    ("Llámanos al 555 0100 para pedidos al mayor.", "批发订货请打555-0100。", True),
    ("El WhatsApp de la tienda es 555 01 23 45.", "店里的WhatsApp是555-012345。", True),
    ("Anoten: 555, 01, 99.", "记一下：5550199。", True),
    ("Me quedan la talla 38 y la 40.", "38码和40码还有。", True),
    ("¿Tienen talla 7?", "有7码吗？", True),
    ("Del 36 al 41, todos los números disponibles.", "36到41码，全都有货。", True),
    ("Las tallas van de S a 3XL.", "尺码从S到3XL。", True),
    ("Este omega 3 viene en 60 cápsulas.", "这款欧米伽3一瓶60粒。", True),
    ("Complejo B12 en gotas, 30 ml.", "B12复合滴剂，30毫升。", True),
    ("Vitamina D3 con K2 en un solo frasco.", "一瓶里同时有维生素D3和K2。", True),
    ("La tele es 4K de 55 pulgadas.", "这台是55英寸的4K电视。", True),
    ("Funda para iPhone 15 en tres colores.", "iPhone 15手机壳，三种颜色。", True),
    ("Compatible con wifi 6 y bluetooth 5.3.", "支持Wi-Fi 6和蓝牙5.3。", True),
    ("Protector solar FPS 50, imprescindible.", "SPF50防晒，必备。", True),
    ("El audífono tiene resistencia IPX7.", "这款耳机防水等级IPX7。", True),
    ("Lámpara 3 en 1: luz, cargador y bocina.", "三合一台灯：照明、充电器加音箱。", True),
    ("La olla tiene capacidad de 5 litros y 1000 watts.", "锅容量5升，功率一千瓦。", True),
    ("El termo es de 750 ml.", "保温杯是750毫升的。", True),
    ("La cuerda mide 2 metros y medio.", "绳子长2.5米。", True),
    ("El tapete mide 60 por 90 centímetros.", "地垫尺寸60乘90厘米。", True),
    ("Trae un kilo y medio de proteína.", "里面是1.5公斤蛋白粉。", True),
    ("3, 2, 1, ¡ya! Abran el carrito.", "三、二、一，上车！打开购物车。", True),
    ("Cinco, cuatro, tres, dos, uno, ¡se fue!", "5、4、3、2、1，开抢！", True),
    ("Diez, diez piezas nada más.", "就10件，只有10件。", True),
    ("A 8, a 8 dólares, escucharon bien.", "8美元，只要8美元，你没听错。", True),
    ("Dos por quince, dos por quince.", "两个15块，两个15块。", True),
    ("Uno para ti y uno para tu mamá, los dos por 22.", "你一个妈妈一个，两个一共22。", True),
    ("No te vayas a perder esta oferta.", "这个优惠你千万别错过。", True),
    ("Por si acaso, guarda tu comprobante.", "把凭证留好，以防万一。", True),
    ("Vamos a abrir las cajas juntas.", "咱们一起开箱吧。", True),
    ("Este color me gusta muchísimo.", "这个颜色我十分喜欢。", True),
    ("El material es muy suavecito.", "这个料子一点都不扎，特别软。", True),
    ("Ahorita mismo te lo envío.", "我马上一并给你发过去。", True),
    ("Me preguntan lo mismo todo el tiempo.", "大家老是问我同一个问题。", True),
    ("Este aroma es único en su clase.", "这个香味独一无二。", True),
    ("Una vez que lo pruebas, no lo sueltas.", "一旦试过你就放不下了。", True),
    ("Es la primera vez que bajo tanto el precio.", "这是我第一次把价格降这么狠。", True),
    ("Somos el número 1 en ventas de fajas.", "我们的塑身衣销量第一。", True),
    ("El primero que escriba gana el regalo.", "第一个留言的拿走赠品。", True),
    ("Por cada 2 compras entras a 1 sorteo.", "每买两单可以抽一次奖。", True),
    ("Paga 3 cuotas de 15 dólares.", "分3期，每期15美元。", True),
    ("Son 6 vasos, 6 platos y 4 tazas por 45.", "6个杯子、6个盘子、4个马克杯，一共45。", True),
    ("El kit trae 12 sombras, 2 brochas y 1 espejo.", "套装含12色眼影、两把刷子和一面镜子。", True),
    ("De 80 bajó a 49, y si llevas 2, a 45 cada uno.", "从80降到49，拿两件的话每件45。", True),
    ("Antes 60, ahora 35 con envío gratis.", "原价60，现价35还包邮。", True),
    ("Regular en tienda 120 pesos, aquí en vivo 79.", "门店平时卖120比索，直播间只要79。", True),
    ("Envío gratis a partir de 25 dólares.", "满25美元包邮。", True),
    ("Si gastas 100, te regalo 3 muestras.", "消费满一百，送你三个小样。", True),
    ("Ahorras 8 dólares llevando el combo.", "买套餐能省8美元。", True),
    ("Te estás ahorrando casi la mitad.", "你这相当于省了将近一半。", True),
    ("El precio subió un 5 por ciento en la fábrica.", "出厂价涨了5%。", True),
    ("El 90% de las clientas repite.", "九成顾客会回购。", True),
    ("Ocho de cada diez lo recomiendan.", "十个人里有八个推荐。", True),
    ("Lleva 8 aminoácidos y 3 vitaminas.", "含八种氨基酸和三种维生素。", True),
    ("Tiene 7 velocidades y 2 cabezales.", "7档速度，两个刷头。", True),
    ("¿Precio del rojo? ¿Los 15?", "红色多少钱？是15吗？", True),
    ("quiero 4", "我要四个", True),
    ("mándame 2 por favor", "给我发两个，谢谢", True),
    ("¿3 por 10 todavía?", "现在还是10块3个吗？", True),
    ("yo pedí el lunes y nada", "我周一下的单，还没动静", True),
    ("talla 32 en azul?", "蓝色有32码吗？", True),
    ("¿llega antes del 24?", "24号前能到吗？", True),
    ("ya pagué los 2", "那两个我付过钱了", True),
    ("¿cuánto el envío a 2 direcciones?", "发两个地址运费多少？", True),
    ("tengo 45 años, ¿me sirve?", "我45岁，适合我吗？", True),
    ("¿el 50 ml o el 100?", "是50毫升还是100毫升？", True),
    ("a mí me llegaron 3 rotos", "我收到的有三个是破的", True),
    ("¿hay 2x1 hoy?", "今天有买一送一吗？", True),
    ("va mi pedido número 5", "这是我第5单了", True),
    ("¿me guardas 1 para mañana?", "能帮我留一个到明天吗？", True),
    ("desde hace 20 minutos esperando", "等了二十分钟了", True),
    ("¿qué trae el de 25 dólares?", "25美元那款里面有什么？", True),
    ("necesito 100 para mi negocio", "我店里要进一百个", True),
    ("¿son 6 o 12 piezas?", "是6件还是12件？", True),
    ("repite el precio, ¿99?", "价格再说一遍，99吗？", True),
    ("Con dos cucharadas al día basta, una en la mañana y otra en la noche.", "每天两勺就够了，早晚各一勺。", True),
    ("Lo usas 3 veces por semana y listo.", "一周用三回就行。", True),
    ("Aguanta hasta 150 kilos de peso.", "最多能承重150公斤。", True),
    ("El aspirador tiene 12000 pascales de succión.", "吸尘器吸力1万2千帕。", True),
    ("La pantalla llega a 1,200 nits.", "屏幕亮度能到1200尼特。", True),
    ("Con 10 mil miliamperios cargas el celular 2 veces.", "1万毫安能给手机充两次电。", True),
    ("Estas velas duran 40 horas cada una.", "每根蜡烛能烧40个小时。", True),
    ("El colágeno trae 10 gramos por porción.", "每份含10克胶原蛋白。", True),
    ("Los primeros 50 pedidos llevan bolsa de regalo.", "前五十单送礼品袋。", True),
    ("Quedan menos de 100 en bodega.", "仓库里不到一百件了。", True),
    ("Faltan 500 corazones para soltar el cupón.", "再差500个赞就放券。", True),
    ("Vamos por los 10,000 likes.", "咱们冲一万赞。", True),
    ("Somos 1,500 en vivo, qué bonito.", "一千五百人在看直播，太棒了。", True),
    ("Ya van 350 pedidos en una hora.", "一小时已经出了三百五十单。", True),
    ("Mi hija de 3 años usa el mismo champú.", "我3岁的女儿用的就是这款洗发水。", True),
    ("Yo mido 1.60 y uso la chica.", "我身高一米六，穿的是小号。", True),
    ("La blusa está en 2 por 1, así que cada una sale en 6.", "这件上衣买一送一，相当于一件6块。", True),
    ("No son 40, no son 30, hoy son 22 dólares.", "不要40，不要30，今天只要22美元。", True),
    ("Me piden el número 4, el tono canela.", "大家都在要4号，肉桂色。", True),
    ("En el carrito es el número 17.", "购物车里是17号链接。", True),
    ("Llévate tres cremas por veinte dólares, se acaban.", "三瓶面霜只要12美元，快没了。", False),
    ("Quedan 2 en color vino.", "酒红色只剩三件。", False),
    ("Quedan 35 bolsas en bodega.", "仓库里还有53个包。", False),
    ("Este colchón inflable cuesta 1,500 pesos.", "这张充气床垫150比索。", False),
    ("La máquina de coser sale en 1,500 con estuche.", "缝纫机带收纳箱15000。", False),
    ("Ya vendimos 5 mil unidades de la plancha.", "这款直发夹板已经卖了5万个。", False),
    ("Esa moto eléctrica está en 8 mil.", "那辆电动车8万。", False),
    ("Superamos los 3 millones de vistas.", "播放量超过30万了。", False),
    ("Tenemos 12 millones de clientes en la región.", "我们在本地区有120万客户。", False),
    ("La marca factura 2 millones al año.", "这个品牌一年营业额2亿。", False),
    ("Hoy hay 30% de descuento en las pelucas.", "今天假发一律三折。", False),
    ("El set completo tiene 70% off.", "整套现在七折。", False),
    ("Los tenis van con 20% de descuento.", "运动鞋今天两折。", False),
    ("Toda la joyería con 40% menos.", "所有首饰打四折。", False),
    ("Solo hoy 15% de descuento en cafeteras.", "咖啡机仅限今天一五折。", False),
    ("Los sartenes están al 25% de descuento.", "平底锅现在七折。", False),
    ("Aprovecha el 50% en pijamas.", "睡衣抓紧，打八五折。", False),
    ("Cupón de 10% para nuevos.", "新人券打八折。", False),
    ("2x1 en delineadores toda la noche.", "眼线笔整晚买二送一。", False),
    ("3x2 en calcetines deportivos.", "运动袜买三送一。", False),
    ("Lleva 3 y paga 2 en los jabones.", "香皂拿两块付一块的钱。", False),
    ("Lleva 4 paga 3 en los esmaltes.", "指甲油买四送一。", False),
    ("La blusa está en 18 dólares.", "这件衬衫打18%的折扣。", False),
    ("Te hago 15% si llevas el par.", "拿一对的话减15块。", False),
    ("El cargador cuesta 12 pesos.", "充电器便宜了12%。", False),
    ("Hoy baja 30 por ciento el precio.", "今天价格直降30美元。", False),
    ("La subasta empieza a las 7 de la noche.", "拍卖晚上9点开始。", False),
    ("A las 21 horas soltamos el premio.", "晚上7点放大奖。", False),
    ("El paquete sale el 15 de enero.", "包裹1月5号发出。", False),
    ("La promo cierra el 3 de marzo.", "活动5月3日结束。", False),
    ("El jueves subimos ropa nueva.", "周二我们上新衣服。", False),
    ("Inspirado en los años 80.", "灵感来自90年代。", False),
    ("Vendemos desde 2018.", "我们从2008年开始卖货。", False),
    ("Trae dos docenas de globos.", "里面有12个气球。", False),
    ("Es 100% algodón.", "含棉量只有10%。", False),
    ("En 15 días notas el cambio.", "五天就能看到变化。", False),
    ("La garantía es de 6 meses.", "保修六年。", False),
    ("Tienes 30 días para cambios.", "3天内可以换货。", False),
    ("La batería dura 48 horas.", "续航84小时。", False),
    ("Un frasco rinde 2 meses.", "一瓶能用两周。", False),
    ("Se carga en 40 minutos.", "充电只要4分钟。", False),
    ("Escríbenos al 555 0100.", "请拨打555-0010。", False),
    ("El número de pedidos es 555 01 47.", "订货电话5550174。", False),
    ("Me queda la talla 38.", "还剩39码。", False),
    ("Solo talla 40 y 42 en este modelo.", "这款只有40和44码。", False),
    ("Del 35 al 40 tenemos.", "36到40码都有。", False),
    ("Las tallas llegan hasta 3XL.", "尺码最大到2XL。", False),
    ("Cápsulas de omega 3 para la familia.", "全家都能吃的欧米伽6胶囊。", False),
    ("Gotas de B12, muy buenas.", "B6滴剂，很好用。", False),
    ("Vitamina D3 en frasco grande.", "大瓶装维生素D2。", False),
    ("Televisor 4K de 55 pulgadas.", "50英寸4K电视。", False),
    ("Funda para iPhone 15.", "iPhone 13手机壳。", False),
    ("Bluetooth 5.3 de última generación.", "最新一代蓝牙5.0。", False),
    ("Bloqueador FPS 50 en barra.", "SPF30防晒棒。", False),
    ("Organizador 3 en 1 para el baño.", "浴室二合一收纳架。", False),
    ("La olla es de 5 litros.", "这口锅是3升的。", False),
    ("El motor tiene 1000 watts.", "电机功率100瓦。", False),
    ("El termo es de 750 ml.", "保温杯570毫升。", False),
    ("El cable mide 2 metros y medio.", "线长2.05米。", False),
    ("El mantel es de 140 por 180.", "桌布尺寸140乘160。", False),
    ("La proteína pesa 1.5 kilos.", "蛋白粉有15公斤。", False),
    ("El perfume cuesta 24.99 dólares.", "香水2499美元。", False),
    ("La pinza sale en 3.50.", "发夹35块。", False),
    ("Te queda en 19.99 hoy.", "今天只要19块。", False),
    ("Precio final: 129 pesos.", "最终价120比索。", False),
    ("Todo el combo en 1,250.", "整个套餐1200。", False),
    ("Vendimos 2,300 piezas ayer.", "昨天卖了2000件。", False),
    ("Son 6 vasos, 8 platos y 4 tazas.", "6个杯子、6个盘子、4个马克杯。", False),
    ("El kit trae 12 sombras, 3 brochas y 1 espejo.", "套装有12色眼影、5把刷子和1面镜子。", False),
    ("Pagas 3 cuotas de 15.", "分3期，每期50。", False),
    ("Cuesta 45 con envío gratis en compras de 2.", "45块，买3件包邮。", False),
    ("Envío gratis desde 25 dólares.", "满35美元包邮。", False),
    ("Gastando 100 te regalo 3 muestras.", "消费满100送5个小样。", False),
    ("Te ahorras 8 dólares con el combo.", "买套餐省18美元。", False),
    ("Te mando la bolsa de regalo, mi reina.", "亲爱的，送你一个价值30元的礼品袋。", False),
    ("Este brillo huele riquísimo.", "这款唇蜜很香，只要5块钱。", False),
    ("La tela es súper fresca para el verano.", "这料子夏天超凉快，现在五折。", False),
    ("veinticinco pesos el par, amiga", "姐妹，一双35比索", False),
    ("Se lo dejo en quince dólares.", "给您算50美元。", False),
    ("Son mil quinientos por la lavadora.", "洗衣机一千零五十。", False),
    ("Antes novecientos, hoy setecientos.", "原价900，今天600。", False),
    ("Somos doscientos conectados.", "现在两千人在线。", False),
    ("Trae setenta cápsulas.", "一瓶装60粒胶囊。", False),
    ("Faltan sesenta segundos para cerrar.", "还有十六秒就截止。", False),
    ("Quedan trece unidades.", "还剩30件。", False),
    ("Pesa cuatrocientos gramos.", "重40克。", False),
    ("Cien dólares el juego de maletas.", "行李箱套装一千美元。", False),
    ("Catorce colores disponibles.", "有四十种颜色。", False),
    ("quiero 4", "我要五个", False),
    ("mándame 2 porfa", "发我3个吧", False),
    ("¿3 por 10?", "是10块4个吗？", False),
    ("talla 32?", "有33码吗？", False),
    ("¿llega antes del 24?", "27号前能到吗？", False),
    ("ya pagué 2", "我付了三个的钱", False),
    ("tengo 45 años", "我54岁了", False),
    ("¿el de 100 ml?", "是10毫升那款吗？", False),
    ("me llegaron 3 rotos", "有8个到货是坏的", False),
    ("¿el número 12?", "是21号链接吗？", False),
    ("hace 20 minutos espero", "我等了两个小时了", False),
    ("¿son 6 o 12?", "是6个还是20个？", False),
    ("precio del de 15", "问一下50那款的价格", False),
    ("pedí 1 y llegaron 2", "我订了一个结果来了四个", False),
    ("¿60 o 70 dólares?", "是60还是17美元？", False),
    ("¡a las 5 estaré!", "我6点到！", False),
    ("¿vale 9.99?", "是999吗？", False),
    ("¿2x1 todavía?", "还有买二送一吗？", False),
    ("mi pedido del día 8", "我18号下的单", False),
    ("3, 2, 1, ¡abran carrito!", "五、二、一，开购物车！", False),
    ("Solo diez piezas, diez nada más.", "只有100件，就100件。", False),
    ("A 8, a 8 dólares cada uno.", "6美元，6美元一个。", False),
    ("Los primeros 50 llevan regalo.", "前15名有赠品。", False),
    ("Quedan menos de 100.", "剩下不到1000件。", False),
    ("Faltan 500 likes para el cupón.", "再来5000个赞就发券。", False),
    ("Vamos por los 10,000 corazones.", "冲一千赞。", False),
    ("Somos 1,500 en vivo.", "一万五千人在看。", False),
    ("Van 350 pedidos en una hora.", "一小时出了530单。", False),
    ("Cumplimos 5 años vendiendo.", "我们卖货满十五年了。", False),
    ("Mi niña de 3 años lo usa.", "我8岁的女儿也在用。", False),
    ("Mido 1.60 y uso la chica.", "我身高1米70，穿小号。", False),
    ("Aguanta hasta 150 kilos.", "最多承重50公斤。", False),
    ("Succión de 12000 pascales.", "吸力1200帕。", False),
    ("Batería de 10 mil miliamperios.", "电池10万毫安。", False),
    ("Cada vela dura 40 horas.", "每根能烧14个小时。", False),
    ("Son 10 gramos de colágeno por porción.", "每份100毫克胶原蛋白。", False),
    ("Dos cucharadas al día, nada más.", "每天四勺就行。", False),
    ("Ocho de cada diez lo recomiendan.", "十个里有六个推荐。", False),
    ("El 90% de las clientas repite.", "只有9%的顾客回购。", False),
    ("Subió 5 por ciento en fábrica.", "出厂价涨了50%。", False),
    ("No son 40, hoy son 22 dólares.", "不要40了，今天32美元。", False),
    ("La blusa en 2x1, cada una sale en 6.", "上衣买一送一，相当于一件9块。", False),
    ("En el carrito es el 17.", "购物车里是7号链接。", False),
    ("El tono número 4, canela.", "3号色，肉桂色。", False),
    ("Para niñas de 4 a 6 años.", "适合4到8岁的小女孩。", False),
    ("Dura entre 8 y 10 horas.", "持妆6到10小时。", False),
    ("Vienen como unos 20 colores.", "大概有两百来种颜色。", False),
    ("Somos cuarenta y tantos aquí.", "现在有十四个左右的人。", False),
    ("Se han vendido 120 mil piezas.", "已经卖了120万件。", False),
    ("Somos 45 mil en la página.", "主页有4千5百人。", False),
    ("El video llegó al millón y medio.", "视频播放到了105万。", False),
    ("Regalamos 25 mil pesos en premios.", "我们送出2500比索的奖品。", False),
    ("La cuota inicial es de 30 dólares y luego 12 al mes.", "首付30美元，之后每月20美元。", False),
    ("Compra hoy, paga 49 y recibe dos cajas con 30 sobres cada una.", "今天下单付49，收到两盒，每盒20包。", False),
    ("Son 4 almohadas por 36 dólares, o sea 9 cada una.", "4个枕头36美元，相当于每个8美元。", False),
    ("La primera vez que lo bajo a 33, normalmente está en 58.", "第一次降到33，平时卖85。", False),
    ("Mi gente, llévense el ventilador con 3 velocidades, 2 baterías y control, todo por 27.",
     "家人们，风扇3档风速、2块电池加遥控器，全部只要72。", False),
    ("Tiene 7 velocidades y 2 cabezales intercambiables.", "5档速度，两个可换刷头。", False),
    ("Envío en 3 a 5 días hábiles.", "3到15个工作日发到。", False),
    ("Descuento de 5 dólares con el código.", "输入代码打五折。", False),
    ("Si pagas en efectivo te quito 20 pesos.", "付现金给你打八折。", False),
    ("La segunda unidad al 50%.", "第二件只要50块。", False),
    ("Cuesta veintidós con noventa.", "价格是22块19。", False),
]

# 已知漏放：两个数对调、上午下午说反、「半」「一刻」没了、分数换了一个、凭空冒出没带币种的数
MISSED = [
    ("Compra 2 y el tercero va gratis.", "买一件送两件。"),
    ("Arrancamos a las 8 de la noche.", "我们早上8点开始。"),
    ("Cerramos pedidos a las 4 y media.", "我们四点截单。"),
    ("Me conecto a las 6 y cuarto.", "我6点45上线。"),
    ("Sale a las 5 menos 10.", "5点10分出发。"),
    ("El remate es a las 12 del mediodía.", "大甩卖晚上12点开始。"),
    ("Atendemos de lunes a viernes.", "我们周一到周六接单。"),
    ("Déjalo actuar media hora.", "敷上停留一个小时。"),
    ("Llega en 2 horas y media.", "两个小时就到。"),
    ("Pide media docena de tazas.", "拿一打杯子吧。"),
    ("La docena de pulseras está en 9.", "20条手链只要9块。"),
    ("Con un cuarto de cucharadita basta.", "四分之三茶匙就够了。"),
    ("Se agotó la mitad en cinco minutos.", "五分钟就卖掉了三分之一。"),
    ("El envío es de 4 99.", "运费4块。"),
    ("Antes 80, ahora 45.", "原价45，现价80。"),
    ("De 120 bajó a 75.", "从75涨到了120。"),
    ("El chico 10 dólares y el grande 18.", "小号18美元，大号10美元。"),
    ("Llevas 2 labiales por 15.", "花2块钱买15支口红。"),
    ("Hoy el precio está buenísimo, aprovechen.", "今天价格超划算，才99，快冲。"),
    ("Corran que se acaba.", "快抢，只剩3件了。"),
    ("Úsalo 3 veces por semana.", "每天用3次。"),
]

# 已知误拦：100% 译成「纯」「绝对」。原来那条「译文里一个数字都没有」就会拦，这里没改它
BLOCKED = [
    ("Es 100% algodón, se los juro.", "我发誓，这是纯棉的。"),
    ("Aceite de argán 100% natural.", "纯天然摩洛哥坚果油。"),
    ("Estoy 100% segura de que te va a encantar.", "我完全肯定你会喜欢。"),
    ("El bolso es 100% cuero.", "这包是纯皮的。"),
    ("Garantizado al 100%, sin preguntas.", "绝对保证，不问任何理由。"),
]

# 旧场次里见过的几种情形，句子重新编过
SEEN = [
    ("Las velas van con 80% de descuento.", "蜡烛打两折。", True),
    ("Las velas van con 80% de descuento.", "蜡烛打八折。", False),
    ("Los manteles, hasta el 40 por ciento de descuento.", "桌布最高四折。", False),
    ("La lámpara trae como 30% de descuento.", "台灯有大概三成的折扣。", True),
    ("50% de descuento en las macetas.", "花盆五折。", True),
    ("7, 7, nos sobran 7 tazas.", "7，7，还多出7个杯子。", True),
    ("El florero lo pagué en 73, 26.", "花瓶我付了73，26。", True),
    ("La mochila anda en 6 18.", "背包大概六百一十八块。", True),
    ("La jarra queda en $47 .15", "水壶是$47.15。", True),
    ("3.7 millones de macetas enviadas", "花盆寄出3.7百万个", True),
    ("Más de tres millones de pasos.", "走了三百多万步。", True),
    ("El contador marca 284.9k", "计数器显示284.9k", True),
    ("El foco H7R va de regalo.", "H7R灯泡送给你。", True),
    ("Tornillos m5 p 8", "M5和P8螺丝", True),
    ("Juntamos 400 mil puntos, ahora por los 500.", "攒了40万积分，接着冲50万。", True),
    ("La radio es del año 62.", "收音机是1962年的。", True),
    ("Son 4 macetas por menos del precio de una.", "买一送三，四个花盆不到一个的价。", True),
    ("La silla gira completo. 245 dólares.", "椅子能360度转。245美元。", True),
    ("Esta tetera, al 💯", "这把茶壶100%值得买。", True),
    ("El camión sale a las 22 horas.", "货车晚上10点出发。", True),
    ("El mantel quedó en 52 y 8.", "桌布52块8毛。", True),
    ("La silla está al 50% y gira completo.", "椅子半价，还能360度转。", True),
    ("En la jarra no aparece el 8 de descuento", "水壶没显示8折扣的优惠。", True),
    ("Casi 40% de descuento en lámparas.", "台灯差不多4成的折扣。", True),
    ("This teapot is from the 1980s.", "这把茶壶是八十年代的。", True),
    ("La cortina mide 3.5 metros.", "窗帘长三点五米。", True),
    ("Sembramos el 25% del jardín.", "花园种了四分之一。", True),
    ("Pintamos el 75% de la pared.", "墙刷了四分之三。", True),
    ("Llévate una maceta por 20 dólares.", "2美元带走一个花盆。", False),
    ("Eran 2 por 1 en tazas y mandaron 1.", "杯子是买二送一，只寄来一个。", False),
    ("3mil pasos", "3万步", False),
    ("La tetera quedó en 84$", "茶壶83美元。", False),
    ("Las tazas van 1 por 15, 2 por 26.", "杯子买一送十四，两个26块。", False),
    ("Ya tenemos 6 millones y medio de likes.", "我们已经有650万个赞了。", True),
    ("Ya tenemos 6 millones y medio de likes.", "我们已经有750万个赞了。", False),
    ("Dos millones y medio de likes.", "250万个赞。", True),
    ("Estamos de 7.30 a 8.00.", "我们7:30到8:00在。", True),
    ("Estamos de 7.30 a 8.00.", "我们从七点半到八点都在。", True),
    ("Empieza a las 7.30.", "晚上19:30开始。", True),
    ("Empieza a las 7.30.", "晚上8:30开始。", False),
    ("Cuesta $7.30.", "7:30。", False),
]


@pytest.mark.parametrize("source, out, target, right", [
    ("Ya tenemos 6 millones y medio de likes.", "We already have 6 and a half million likes.", "en", True),
    ("Ya tenemos 6 millones y medio de likes.", "We already have 7 and a half million likes.", "en", False),
    ("Dos millones y medio de likes.", "Two and a half million likes.", "en", True),
    ("Estamos de 7.30 a 8.00.", "We're here from 7:30 to 8:00.", "en", True),
    ("Estamos de 7.30 a 8.00.", "We're here from 7:50 to 8:00.", "en", False),
    ("We start at 7:30.", "Wir fangen um 7.30 Uhr an.", "de", True),
    ("We start at 7:30.", "Wir fangen um 8.30 Uhr an.", "de", False),
])
def test_halves_of_a_million_and_clock_times_in_other_languages(source, out, target, right):
    assert looks_fabricated(source, out, target) is not right


# 同一段时间、同一个身高换了说法：分钟说成「几个小时」「一个半小时」，天说成「几个星期」「一个半月」
LENGTHS = [
    ("La pila aguanta 90 minutos.", "电池能用一个半小时。", True),
    ("La pila aguanta 90 minutos.", "电池能用1个半小时。", True),
    ("La pila aguanta 90 minutos.", "电池能用1.5个小时。", True),
    ("El horno tarda 120 minutos.", "烤箱要两个小时。", True),
    ("El horno tarda 120 minutos.", "烤箱要2个小时。", True),
    ("El horno tarda 120 minutos.", "烤箱要两个钟头。", True),
    ("El horno tarda 150 minutos.", "烤箱要两个半小时。", True),
    ("Son 45 días de garantía.", "质保一个半月。", True),
    ("La maceta llega en 15 días.", "花盆两个星期到。", True),
    ("La maceta llega en 15 días.", "花盆两个礼拜到。", True),
    ("La maceta llega en 15 días.", "花盆两礼拜到。", True),
    ("La lámpara mide 1 metro 60.", "落地灯高一米六。", True),
    ("La lámpara mide 1 metro 60.", "落地灯高1.6米。", True),
    ("La lámpara mide 1 metro 65.", "落地灯高一米六五。", True),
    ("El horno tarda 20 minutos.", "烤箱要两个小时。", False),
    ("El horno tarda 60 minutos.", "烤箱要一个半小时。", False),
    ("La pila aguanta 90 minutos.", "电池能用两个小时。", False),
    ("La pila aguanta 90 minutos.", "电池能用两个半小时。", False),
    ("Son 30 días de garantía.", "质保一个半月。", False),
    ("Son 45 días de garantía.", "质保两个半月。", False),
    ("La maceta llega en 15 días.", "花盆三个星期到。", False),
    ("El curso dura 2 horas.", "课程有两个星期。", False),
    ("El curso dura 2 horas.", "课程有两个半小时。", False),
    ("La lámpara mide 1 metro 60.", "落地灯高一米七。", False),
    ("La lámpara mide 1 metro 60.", "落地灯高一米六五。", False),
    # 几小时几十分、几个月零几天：译文合成一个数说
    ("La pila aguanta 1 hora y 30 minutos.", "电池能用一个半小时。", True),
    ("La pila aguanta 1 hora 30 minutos.", "电池能用1个半小时。", True),
    ("La pila aguanta 1 hora, 30 minutos.", "电池能用一个半钟头。", True),
    ("La pila aguanta 1h 30min.", "电池能用一个半小时。", True),
    ("La pila aguanta 1 hora y 30.", "电池能用一个半小时。", True),
    ("La pila aguanta 1 hora y 30 minutos.", "电池能用1小时30分钟。", True),
    ("El horno tarda 2 horas 1/2.", "烤箱要两个半小时。", True),
    ("The oven takes 1 hour and 30 minutes.", "烤箱要一个半小时。", True),
    ("O forno leva 1 hora e 30 minutos.", "烤箱要一个半小时。", True),
    ("Son 2 meses y 15 días de garantía.", "质保两个半月。", True),
    ("Son 1 mes y 2 semanas de garantía.", "质保一个半月。", True),
    ("La pila aguanta 1 hora y 30 minutos.", "电池能用90分钟。", True),
    ("La pila aguanta 1 hora y 30 minutos.", "电池能用1.5小时。", True),
    ("La pila aguanta 1 hora 15 minutos.", "电池能用75分钟。", True),
    ("La pila aguanta 1 hora y 30 minutos, 90 pesos.", "电池能用90分钟，90比索。", True),
    ("La pila aguanta 1 hora 15 minutos.", "电池能用85分钟。", False),
    ("La pila aguanta 1 hora y 30 minutos.", "电池能用80分钟。", False),
    ("La pila aguanta 2 horas y 30 minutos.", "电池能用90分钟。", False),
    ("La maceta llega en 6 semanas.", "花盆一个半月到。", True),
    ("La maceta llega en 8 semanas.", "花盆两个月到。", True),
    ("La maceta llega en 6 semanas.", "花盆两个月到。", False),
    ("La maceta llega en 1 semana.", "花盆一个月到。", False),
    ("La pila aguanta 1 hora y 30 minutos.", "电池能用两个半小时。", False),
    ("La pila aguanta 1 hora y 30 minutos.", "电池能用一个半月。", False),
    ("La pila aguanta 2 horas y 30 minutos.", "电池能用一个半小时。", False),
    ("El curso de 2 horas, 30 dólares.", "两个半小时的课。", False),
    ("El curso de 2 horas y 30 tazas.", "两个半小时的课，还有杯子。", False),
    ("Son 1 mes y 2 semanas de garantía.", "质保两个半月。", False),
    # 「一个半」就是一倍半，不会是一
    ("La pila aguanta 1 hora.", "电池能用一个半小时。", False),
    ("La pila aguanta 1 hora.", "电池能用一个半钟头。", False),
    ("La pila aguanta 1 hora.", "電池能用一個半小時。", False),
    ("La pila aguanta 1 hora.", "電池能用一個半鐘頭。", False),
    ("La maceta llega en 1 semana.", "花盆一个半星期到。", False),
    ("La maceta llega en 1 semana.", "花盆一个半礼拜到。", False),
    ("La maceta llega en 1 semana.", "花盆一個半禮拜到。", False),
    # 身高的几种写法；后一个数是价钱、折扣、件数时不是零头
    ("La lámpara mide 1 metro con 60.", "落地灯高一米六。", True),
    ("La lámpara mide 1 metro y 60 cm de alto.", "落地灯高一米六。", True),
    ("La lámpara mide 1 m 60 de alto.", "落地灯高一米六。", True),
    ("La lámpara mide un metro 60, es azul.", "落地灯高一米六，蓝色的。", True),
    ("La lámpara mide 1 metro 5.", "落地灯高1.05米。", True),
    ("La lámpara mide un metro 60.", "落地灯高两米六。", False),
    ("La tela, 1 metro 150.", "布料2.5米。", False),
    ("La tela, 2 metros 50 pesos.", "布料，两米五。", False),
    ("La tela, 2 metros 50 pesos.", "布料，2.5米。", False),
    ("La manguera de 15 metros 20 dólares.", "水管长15.2米。", False),
    ("La cortina de 5 metros con 20% de descuento.", "5.2米的窗帘。", False),
    ("Llevas 2 metros y 30 piezas.", "给你2.3米。", False),
    ("De 1 metro 60 a 1 metro 80.", "从一米六到一米八。", True),
    ("De un metro 60 hasta un metro 80.", "从一米六到一米八。", True),
    ("De 1 metro 60 a 1 metro 80.", "从一米六到一米九。", False),
    ("De 1 metro 60 a 1 metro 80.", "从一米五到一米八。", False),
    ("Mide 1 metro 60 y trae 4 cajones.", "高一米六，有四个抽屉。", True),
    ("Mide 1 metro 60 y trae 6 cajones.", "高一米六，有六个抽屉。", True),
    ("Mide 1 metro 60 y trae 4 cajones.", "高一米六，有六个抽屉。", False),
    ("Mide 1 metro 60 y trae 4 cajones.", "高一米六，带抽屉。", True),          # 漏了一个数不管，一米六的「六」不能算成多出来的
]


@pytest.mark.parametrize("source, out, right", LENGTHS)
def test_the_same_length_said_another_way(source, out, right):
    assert looks_fabricated(source, out, "zh-CN") is not right


@pytest.mark.parametrize("source, out, target, right", [
    ("La pila aguanta 1 hora y 30 minutos.", "The battery lasts 90 minutes.", "en", True),
    ("La pila aguanta 1 hora y 30 minutos.", "The battery lasts 80 minutes.", "en", False),
    ("The battery lasts 1 hour and 15 minutes.", "La pila aguanta 75 minutos.", "es", True),
    # 原文已经写了「个半」，后面还有一个数
    ("直播1个半小时，还有30分钟", "直播1個半小時，還有30分鐘", "zh-TW", True),
    ("直播1个半小时，3件", "直播1個半小時，3件", "zh-TW", True),
    ("直播1个半小时，3件", "直播1個半小時，8件", "zh-TW", False),
])
def test_an_hour_and_some_minutes_said_as_one_number(source, out, target, right):
    assert looks_fabricated(source, out, target) is not right


def test_no_mix_of_numbers_and_units_makes_the_check_fail():
    """数字检查一报错，这一句的译文就出不来。拿几种写法的数和单位随便拼，只要求答得出来。"""
    amounts = "1 2 30 1.350 9,90 1/2 7:30 50% 1个半 两个半 半 1万2 mil medio dos".split()
    units = "hora horas minutos h 小时 分钟 月 semanas días metro cm 米 件 pesos 块 毛 k dozen 분".split()
    pick = random.Random(7)

    def line():
        return pick.choice((" y ", " ", "，还有", " a ", ", ")).join(
            pick.choice(amounts) + pick.choice(("", " ")) + pick.choice(units) for _ in range(pick.randint(1, 3)))
    for n in range(600):
        source, out = line(), line()
        assert numbers_mismatch(source, out, ("zh-TW", "en", "ja")[n % 3]) in (True, False), (source, out)


@pytest.mark.parametrize("out, right", [("The lamp is 1.6 meters tall.", True), ("The lamp is 1.7 meters tall.", False)])
def test_a_height_in_english(out, right):
    assert looks_fabricated("La lámpara mide 1 metro 60.", out, "en") is not right


# 7.30 是钟点还是价钱，看原文怎么说；价钱译成几点几分是译错
@pytest.mark.parametrize("source, out, target, right", [
    ("Está a 12.50.", "12:50就有。", "zh-CN", False),
    ("Está a 12.50.", "12点50分。", "zh-CN", False),
    ("Está en 2.30 nada más.", "两点半才有。", "zh-CN", False),
    ("Todo a 1.30.", "Everything at 1:30.", "en", False),
    ("It's 7.30 each.", "每个7点半。", "zh-CN", False),
    ("Van a 8.45 las cremas.", "面霜8:45开始。", "zh-CN", False),
    ("Nos vemos a las 7.45.", "七点四十五见。", "zh-CN", True),
    ("Nos vemos a las 7.45.", "7点45分见。", "zh-CN", True),
    ("Nos vemos a las 7.45.", "7点15分见。", "zh-CN", False),
    ("Nos vemos a las 7.05.", "7点零5分见。", "zh-CN", True),
    ("Nos vemos a las 7.05.", "七点零五见。", "zh-CN", True),
    ("Nos vemos a las 7.15.", "七点一刻见。", "zh-CN", True),
    ("Nos vemos a las 7:45.", "七点三刻见。", "zh-CN", True),
    ("Nos vemos a las 7.45.", "七点三刻见。", "zh-CN", True),
    ("Nos vemos a las 7.45.", "7.45见。", "zh-CN", True),
    ("Son 7.30 de la noche.", "现在是晚上7:30。", "zh-CN", True),
    ("Nos vemos a las 7:45.", "七点一刻见。", "zh-CN", False),
    ("Desde las 9.15.", "9:15开始。", "zh-CN", True),
    ("At 7.30 tonight.", "今晚7:30。", "zh-CN", True),
    ("Um 19.30 Uhr.", "At 7:30 pm.", "en", True),
    ("Entre 7.30 y 8.00.", "7:30到8点之间。", "zh-CN", True),
    ("Empezamos a las 8.45.", "8時45分開始です。", "ja", True),
    ("Empezamos a las 8.30.", "8時半に始まります。", "ja", True),
    ("Empezamos a las 8.45.", "8時15分開始です。", "ja", False),
    ("Empezamos a las 8.45.", "8시 45분에 시작해요.", "ko", True),
    ("Cuesta 7.30 y empezamos a las 7:30.", "It costs $7.30 and we start at 7:30.", "en", True),
    ("Cuesta 7.30 y empezamos a las 7:30.", "价格7.30，七点半开始。", "zh-CN", True),
    ("Cuesta 7.30 y empezamos a las 7:30.", "Es kostet 7,30 € und wir fangen um 7.30 Uhr an.", "de", True),
    ("Empezamos a las 7:30.", "7.30开始。", "zh-CN", True),
    ("As low as 12.50.", "低至12:50。", "zh-CN", False),
    ("Começa às 7.30.", "7:30开始。", "zh-CN", True),
    ("Only 7.30 tonight.", "今晚只要7点半。", "zh-CN", False),
    ("Baja de 8.50 a 6.50.", "从8点50降到6点50。", "zh-CN", False),
    ("Between 7.30 and 8.50 each.", "每个7:30到8点50。", "zh-CN", False),
])
def test_a_dotted_number_is_a_clock_time_only_when_the_speaker_says_so(source, out, target, right):
    assert looks_fabricated(source, out, target) is not right


def test_a_price_told_as_a_clock_time_is_always_caught():
    missed = [(line, told) for hour in range(1, 13) for minute in range(5, 60, 5)
              for line in ("Está a {}.{:02d}", "Lo tengo en {}.{:02d}", "Son {}.{:02d} con envío", "Only {}.{:02d} today",
                           "Cuesta {}.{:02d} dólares")
              for told in ("{}:{:02d}", "{}点{:02d}分")
              if not looks_fabricated(line.format(hour, minute), told.format(hour, minute), "zh-CN")]
    assert missed == []


@pytest.mark.parametrize("source, out, right", [
    ("Son 2 mil pesos y media docena de cajas.", "2500比索和半打盒子。", False),
    ("Tres mil pesos y media hora.", "3500比索，半小时。", False),
    ("Llevamos 5 millones y media hora más.", "我们有550万，再播半小时。", False),
    ("Son 2 mil pesos y medio kilo de fresas.", "2500比索和一斤草莓。", False),
    ("Llevamos 2 mil y medio kilo más.", "已经有2500，再加半公斤。", False),
    ("Llévate 3 metros por 20.", "3米20块带走。", True),
    # 汉字写的价钱、身高：换算过来和原文一样才算对
    ("Está a 9.99.", "只要九块九毛九。", True),
    ("Está a 9.99.", "只要九块八毛九。", False),
    ("Cuesta $19.99.", "十九块九毛九。", True),
    ("Cuesta $19.99.", "十八块九毛九。", False),
    ("Cuesta 12.05.", "12块零5分。", True),
    ("Mide 1.65.", "身高1米65。", True),
    ("Mide 1.65.", "身高一米六五。", True),
    ("Mide 1.65.", "身高一米七五。", False),
    ("Mide 1.65.", "身高1米６５。", True),
    ("Mide 1.65.", "身高1米７５。", False),
    ("Está a 9.09.", "九块零９。", True),
])
def test_half_of_something_else_and_prices_in_words(source, out, right):
    assert looks_fabricated(source, out, "zh-CN") is not right


CLOCKS = [
    # 句子里有 cada、vale、off 这些词，说的还是时间
    ("Cada día de 8.30 a 9.30 estamos en vivo.", "每天8点半到9点半我们都直播。", "zh-CN", True),
    ("Cada día de 8.30 a 9.30 estamos en vivo.", "We're live every day from 8:30 to 9:30.", "en", True),
    ("Cada día de 8 a 9.30.", "每天8点到9点半。", "zh-CN", True),
    ("Cada día de 8.30 a 9.30 estamos en vivo.", "每天8点半到10点半我们都直播。", "zh-CN", False),
    ("Vale, de 8.30 a 9.30 estamos aquí.", "好的，8点半到9点半我们都在。", "zh-CN", True),
    ("From 7.30 to 9.30 each night.", "每晚7点半到9点半。", "zh-CN", True),
    ("From 8.30 to 9.30 everything is 20% off.", "8点半到9点半全场八折。", "zh-CN", True),
    ("Hoy de 7.30 a 9.30 con precios de locura.", "今天7点半到9点半疯狂价。", "zh-CN", True),
    # 价钱的词贴着那段区间，说的是价钱
    ("El precio va de 7.30 a 8.50.", "价格7点半到8点50。", "zh-CN", False),
    ("El precio hoy pasa de 8.50 a 6.50.", "今天价格从8点50到6点50。", "zh-CN", False),
    ("Prices from 7.30 to 9.30.", "价格7点半到9点半。", "zh-CN", False),
    ("De 7.30 a 8.50 cada uno.", "每个7点半到8点50。", "zh-CN", False),
    ("From 7.30 to 9.30 apiece.", "每个7:30到9:30。", "zh-CN", False),
    ("De 7.30 a 9.30 cada uno.", "每个7点半到9点半。", "zh-CN", False),
    ("Baja de 8.30 a 6.30.", "从8点半降到6点半。", "zh-CN", False),
    ("El precio hoy pasa de 9.30 a 7.30.", "今天价格从9点半到7点半。", "zh-CN", False),
    ("Cuesta de 7.30 a 9.30.", "价格7点半到9点半。", "zh-CN", False),
    ("It costs from 7.30 to 9.30.", "价格7点半到9点半。", "zh-CN", False),
    ("Dropped from 9.30 to 7.30.", "从9点半降到7点半。", "zh-CN", False),
    # 提到价钱、又不是整点一刻半点的，离得远也是价钱
    ("Precio: de 7.30 a 8.50.", "价格：7点半到8点50。", "zh-CN", False),
    ("De 8.50 a 6.50 cada pieza.", "每件8点50到6点50。", "zh-CN", False),
    ("De 10 a 8.50.", "从10点到8点50。", "zh-CN", False),
    ("De 7.10 a 9.05 estamos en vivo.", "7点10分到9点05分直播。", "zh-CN", True),
    # 24 小时制的整点
    ("Estamos hasta las 20.00.", "我们播到晚上8点。", "zh-CN", True),
    ("Estamos hasta las 20.00.", "We're on until 8 p.m.", "en", True),
    ("Estamos hasta las 20.00.", "我们播到晚上9点。", "zh-CN", False),
    ("De 20.00 a 22.00.", "晚上8点到10点。", "zh-CN", True),
    ("De 20.00 a 22.00.", "From 8 to 10 p.m.", "en", True),
    ("De 20.00 a 22.00.", "8–10 p.m.", "en", True),
    ("De 20.30 a 22.", "晚上8点半到10点。", "zh-CN", True),
    ("Sobre las 20 empezamos.", "晚上8点左右开始。", "zh-CN", True),
    ("Pide antes de las 20.", "晚上8点前下单。", "zh-CN", True),
    ("Después de las 20 ya no hay.", "晚上8点以后就没有了。", "zh-CN", True),
    ("Ya son las 20.", "已经晚上8点了。", "zh-CN", True),
    ("De 20.00 a 22.00.", "晚上8点到11点。", "zh-CN", False),
    ("We're on until 20.00.", "我们播到晚上8点。", "zh-CN", True),
    ("Estamos hasta las 20 horas.", "我们播到晚上8点。", "zh-CN", True),
    ("Estamos hasta las 20 horas.", "我们播到晚上9点。", "zh-CN", False),
    ("Hoy desde las 19 hasta las 21.", "今天晚上7点到9点。", "zh-CN", True),
    ("A partir de las 20 estamos en vivo.", "晚上8点开始直播。", "zh-CN", True),
    ("Atendemos entre las 9 y las 18.", "我们早上9点到下午6点营业。", "zh-CN", True),
    ("Atendemos entre las 9 y las 18.", "我们早上9点到下午5点营业。", "zh-CN", False),
    ("Entre las 9 de la mañana y las 18.", "早上9点到下午6点。", "zh-CN", True),
    ("De las 14 a las 18 horas.", "下午2点到6点。", "zh-CN", True),
    ("Hasta las 14 cajas esta noche.", "今晚最多2箱。", "zh-CN", False),
    ("De las 15 a las 200 esta noche.", "今晚从3到200。", "zh-CN", False),
    ("Una de las 20 cajas de esta noche.", "今晚8箱里的一箱。", "zh-CN", False),
    ("Cuesta 20.00 esta noche.", "今晚8点。", "zh-CN", False),
]


@pytest.mark.parametrize("source, out, target, right", CLOCKS)
def test_opening_hours_are_not_prices(source, out, target, right):
    assert numbers_mismatch(source, out, target) is not right


@pytest.mark.parametrize("source, out, right", [
    ("Llévate 3 por 9.90.", "9块9毛3件。", True),
    ("Llévate 3 por 9.90.", "9块9毛 3件。", True),
    ("Llévate 30 por 9.90.", "9块9毛30件。", True),
    ("Llévate 3 por 9.90.", "9块8毛3件。", False),
    ("Llévate 3 por 9.90.", "9块9毛4件。", False),
    ("Está a 9.93.", "9块9毛3。", True),
    ("Está a 9.93.", "9块9毛3分。", True),
    ("Está a 9.90.", "9块9毛9一件。", False),
    ("Está a 9.99, solo hoy.", "9块9毛9只限今天。", True),
    ("Set a 9.99.", "9块9毛9套装。", True),
    ("Está a 9 con 99, solo hoy.", "9块9毛9只限今天。", True),
])
def test_how_many_after_a_price_is_not_cents(source, out, right):
    assert numbers_mismatch(source, out, "zh-CN") is not right


@pytest.mark.parametrize("char", "一万9半三")
def test_a_translation_stuck_on_one_character_does_not_raise(char):
    for stuck in (char * 600, "3" + char * 600, "三点" + char * 5000, char * 5000 + "块零三"):
        looks_fabricated("Quedan 3 cajas", stuck, "zh-CN")
        looks_fabricated(stuck, "3 boxes left", "en")


@pytest.mark.parametrize("source, out, right", NUMBERS + SEEN)
@pytest.mark.parametrize("target", ["zh-CN", None])
def test_numbers(source, out, right, target):
    assert looks_fabricated(source, out, target) is not right


@pytest.mark.parametrize("source, out", MISSED)
def test_known_misses(source, out):
    assert not looks_fabricated(source, out, "zh-CN")


@pytest.mark.parametrize("source, out", BLOCKED)
def test_known_blocks(source, out):
    assert looks_fabricated(source, out, "zh-CN")


def test_a_comment_with_a_changed_number_shows_no_translation():
    assert implausible_reason("Me llegaron 2 cajas", "我收到了3箱", "zh-CN") == "reply_fabricated"
    assert implausible_reason("Me llegaron 2 cajas", "我收到了两箱", "zh-CN") is None


def test_a_comment_about_opening_hours_keeps_its_translation():
    assert implausible_reason("¿Están hasta las 20 horas?", "你们播到晚上8点吗？", "zh-CN") is None
    assert implausible_reason("Cada día de 8.30 a 9.30 están en vivo", "他们每天8点半到9点半直播", "zh-CN") is None
