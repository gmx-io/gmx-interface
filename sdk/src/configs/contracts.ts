import { type Address, zeroAddress } from "viem";

import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, AVALANCHE_FUJI, MEGAETH, ContractsChainId } from "./chains";

export const CONTRACTS = {
  [ARBITRUM]: {
    // V1
    Vault: "0x489ee077994B6658eAfA855C308275EAd8097C4A",
    VaultReader: "0xfebB9f4CAC4cD523598fE1C5771181440143F24A",
    Reader: "0x2b43c90D1B727cEe1Df34925bcd5Ace52Ec37694",
    GlpManager: "0x3963FfC9dff443c2A94f21b129D429891E32ec18",
    RewardRouter: "0x5E4766F932ce00aA4a1A82d3Da85adf15C5694A1",
    RewardRouterV3: "0xF6Ba2B1a33c5bdA5D7Cd5FD971E859430F465719",
    GlpRewardRouter: "0xB95DB5B167D75e6d04227CfFFA61069348d271F5",
    RewardReader: "0x8BFb8e82Ee4569aee78D03235ff465Bd436D40E0",
    GovToken: "0x2A29D3a792000750807cc401806d6fd539928481",
    NATIVE_TOKEN: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    GLP: "0x4277f8F2c384827B5273592FF7CeBd9f2C1ac258",
    GMX: "0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a",
    ES_GMX: "0xf42Ae1D54fd613C9bb14810b0588FaAa09a426cA",
    BN_GMX: "0x35247165119B69A40edD5304969560D0ef486921",
    USDG: "0x45096e7aA921f27590f8F19e457794EB09678141",
    ES_GMX_IOU: "0x6260101218eC4cCfFF1b778936C6f2400f95A954",
    StakedGmxTracker: "0x908C4D94D34924765f1eDc22A1DD098397c59dD4",
    BonusGmxTracker: "0x4d268a7d4C16ceB5a606c173Bd974984343fea13",
    FeeGmxTracker: "0xd2D1162512F927a7e282Ef43a362659E4F2a728F",
    StakedGlpTracker: "0x1aDDD80E6039594eE970E5872D247bf0414C8903",
    FeeGlpTracker: "0x4e971a87900b931fF39d1Aad67697F49835400b6",
    ExtendedGmxTracker: "0x0755D33e45eD2B874c9ebF5B279023c8Bd1e5E93",

    StakedGmxDistributor: "0x23208B91A98c7C1CD9FE63085BFf68311494F193",
    StakedGlpDistributor: "0x60519b48ec4183a61ca2B8e37869E675FD203b34",

    GmxVester: "0x199070DDfd1CFb69173aa2F7e20906F26B363004",
    GlpVester: "0xA75287d2f8b217273E7FCD7E86eF07D33972042E",
    AffiliateVester: "0x7c100c0F55A15221A4c1C5a25Db8C98A81df49B2",
    OrphanRatioVester: "0x0ccF3836DAd54eD9abcc6C5D5dB0Ccd19291B4F6",
    RatioVesterReader: "0x04a6502933c8ac23ffE73B566970309040074CF0",

    PositionRouter: "0xb87a436B93fFE9D75c5cFA7bAcFff96430b09868",

    UniswapGmxEthPool: "0x80A9ae39310abf666A87C743d6ebBD0E8C42158E",
    ReferralStorage: "0xe6fab3F0c7199b0d34d7FbE83394fc0e0D06e99d",

    // Synthetics
    DataStore: "0xFD70de6b91282D8017aA4E741e9Ae325CAb992d8",
    EventEmitter: "0xC8ee91A54287DB53897056e12D9819156D3822Fb",
    SubaccountRouter: "0x63e3fFcF0bBc43F2ed253134EBA534E31A268509",
    ExchangeRouter: "0x6776c2b52179BC737193DE3bc75262681006AA27",
    DepositVault: "0xF89e77e8Dc11691C9e8757e84aaFbCD8A67d7A55",
    WithdrawalVault: "0x0628D46b5D145f183AdB6Ef1f2c97eD1C4701C55",
    OrderVault: "0x31eF83a530Fde1B38EE9A18093A333D8Bbbc40D5",
    ShiftVault: "0xfe99609C4AA83ff6816b64563Bdffd7fa68753Ab",
    SyntheticsReader: "0xAda708aFf0f1D784D28cd8Ff4d6D977fF9599e5D",
    SyntheticsRouter: "0x7452c558d45f8afC8c83dAe62C3f8A5BE19c71f6",

    SimulationRouter: "0x3C81eBE9892431B5c9B8Eff7904c2a09397014D1",

    GlvReader: "0x51fe0b7919e1208a717E9B16a097C1C3D70eFbf6",
    GlvRouter: "0x321EB66dD95ad33715ee615AAb8dAC6394E7b3F9",
    GlvVault: "0x393053B58f9678C9c28c2cE941fF6cac49C3F8f9",

    WithdrawalHandler: "0xe93fA5956199d1e395885AB10BBE45b0Bd04F0F2",
    GlvWithdrawalHandler: "0xfa297c078F023401d98236cC4827F660F5197c90",
    SwapHandler: "0xeB09bca16e49a118daf9ae5164F050B7e7235077",
    GelatoRelayRouter: "0xE6c871230F758F03b39D4Fb5ea3fc7B49E9dAc64",
    SubaccountGelatoRelayRouter: "0xC3969579D6ec54879F078c36F6B364cDbd1B557B",

    MultichainClaimsRouter: "0x7b2b62a4604417d0340Ed3A837BA66ad3a5eeAd7",
    MultichainGlvRouter: "0xf9B01d45B2c5022429c3f745e5A2E700B02cEBeb",
    MultichainGmRouter: "0xa334b4e3f92a91e927f061494A95d84B7F0D134d",
    MultichainOrderRouter: "0x5cFdc00811d0697D18b080f4E4fEB092a3b18671",
    MultichainSubaccountRouter: "0xa2d9D6B0904929A1CD43c3762931Eb19ca1b4215",
    MultichainTransferRouter: "0xC993eF170859DAE0241a3c12B8186e456Fa1c1B0",
    MultichainVault: "0xCeaadFAf6A8C489B250e407987877c5fDfcDBE6E",
    LayerZeroProvider: "0xCb60d0A8372Cb8f8a074d304F88bA851FC5E8e29",

    ChainlinkPriceFeedProvider: "0x90218fbb064b1475E4382b041Cc7ccF08AF718B0",
    ClaimHandler: "0xc581aF9d20b1d95e456e4Bb9E3039aa0d48F9891",

    OrderChangeHandler: "0xb671c007F8f982457707dDD93861C5027ad0DB0b",
    OrderChangeRouter: "0x2b5aE23eD0C1f8900BfeB7FB18eCD2cBcC9bA25b",
    GelatoRelayOrderChangeRouter: "0x6a9401b954913CBe9447fA0896C8307Ff743eb18",
    SubaccountGelatoRelayOrderChangeRouter: "0x69D88133Dcb3BC949e29F844cB02b6419625D824",
    MultichainOrderChangeRouter: "0x02567Da1EBEE3616980089C71f3cc2E113c40Aa8",
    MultichainSubaccountOrderChangeRouter: "0x29A3D6d0e741FD61F88c8193d643328f94F1EF64",

    // External
    ExternalHandler: "0x389CEf541397e872dC04421f166B5Bc2E0b374a5",
    KyberSwapRouter: "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5",
    Multicall: "0xe79118d6D92a4b23369ba356C90b9A7ABf1CB961",
    ArbitrumNodeInterface: "0x00000000000000000000000000000000000000C8",
    ArbSys: "0x0000000000000000000000000000000000000064",
    LayerZeroEndpoint: "0x1a44076050125825900e736c501f859c50fE728c",
  },
  [AVALANCHE]: {
    // V1
    Vault: "0x9ab2De34A33fB459b538c43f251eB825645e8595",
    VaultReader: "0x66eC8fc33A26feAEAe156afA3Cb46923651F6f0D",
    Reader: "0x2eFEE1950ededC65De687b40Fd30a7B5f4544aBd",
    GlpManager: "0xD152c7F25db7F4B95b7658323c5F33d176818EE4",
    RewardRouter: "0x091eD806490Cc58Fd514441499e58984cCce0630",
    RewardRouterV3: "0xcA9b890200c9de2fD36a69f0EDaE22665DC729cD",
    GlpRewardRouter: "0xB70B91CE0771d3f4c81D87660f71Da31d48eB3B3",
    RewardReader: "0x04Fc11Bd28763872d143637a7c768bD96E44c1b6",
    GovToken: "0x0ff183E29f1924ad10475506D7722169010CecCb",
    NATIVE_TOKEN: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
    GLP: "0x01234181085565ed162a948b6a5e88758CD7c7b8",
    GMX: "0x62edc0692BD897D2295872a9FFCac5425011c661",
    ES_GMX: "0xFf1489227BbAAC61a9209A08929E4c2a526DdD17",
    BN_GMX: "0x8087a341D32D445d9aC8aCc9c14F5781E04A26d2",
    USDG: "0xc0253c3cC6aa5Ab407b5795a04c28fB063273894",
    ES_GMX_IOU: "0x6260101218eC4cCfFF1b778936C6f2400f95A954", // placeholder address

    StakedGmxTracker: "0x2bD10f8E93B3669b6d42E74eEedC65dd1B0a1342",
    BonusGmxTracker: "0x908C4D94D34924765f1eDc22A1DD098397c59dD4",
    FeeGmxTracker: "0x4d268a7d4C16ceB5a606c173Bd974984343fea13",
    StakedGlpTracker: "0x9e295B5B976a184B14aD8cd72413aD846C299660",
    FeeGlpTracker: "0xd2D1162512F927a7e282Ef43a362659E4F2a728F",
    ExtendedGmxTracker: "0xB0D12Bf95CC1341d6C845C978daaf36F70b5910d",

    StakedGmxDistributor: "0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a",
    StakedGlpDistributor: "0xDd593Cf40734199afc9207eBe9ffF23dA4Bf7720",

    GmxVester: "0x472361d3cA5F49c8E633FB50385BfaD1e018b445",
    GlpVester: "0x62331A7Bd1dfB3A7642B7db50B5509E57CA3154A",
    AffiliateVester: "0x754eC029EF9926184b4CFDeA7756FbBAE7f326f7",
    OrphanRatioVester: "0x3A664088D3db8Cc13d5201cB28E70176D4DDd0f1",
    RatioVesterReader: "0x7915aF2a4771B98dd7E6f2336960D8A956DFf188",

    PositionRouter: "0xffF6D276Bc37c61A23f06410Dce4A400f66420f8",

    TraderJoeGmxAvaxPool: "0x0c91a070f862666bbcce281346be45766d874d98",
    ReferralStorage: "0x827ed045002ecdabeb6e2b0d1604cf5fc3d322f8",

    // Synthetics
    DataStore: "0x2F0b22339414ADeD7D5F06f9D604c7fF5b2fe3f6",
    EventEmitter: "0xDb17B211c34240B014ab6d61d4A31FA0C0e20c26",
    SubaccountRouter: "0x2A929c97Ec71ced74675C2b5175Afa8927A28404",
    ExchangeRouter: "0x5b7693839ef8d767168891797B9d2f319e351672",
    DepositVault: "0x90c670825d0C62ede1c5ee9571d6d9a17A722DFF",
    WithdrawalVault: "0xf5F30B10141E1F63FC11eD772931A8294a591996",
    OrderVault: "0xD3D60D22d415aD43b7e64b510D86A30f19B1B12C",
    ShiftVault: "0x7fC46CCb386e9bbBFB49A2639002734C3Ec52b39",
    SyntheticsReader: "0x9390285097B4a1997B91F61AF756DCD2509FcD0F",
    SyntheticsRouter: "0x820F5FfC5b525cD4d88Cd91aCf2c28F16530Cc68",

    SimulationRouter: "0x25B13cEE3D0d3bB318C64d121b7c9983D0EBD795",

    GlvReader: "0x79B6Bf52D49d215724951c5a9A541f8A2Ee165Bc",
    GlvRouter: "0x5B8c1B498CCDDCAad36B5C81e48D773Ad338145D",
    GlvVault: "0x527FB0bCfF63C47761039bB386cFE181A92a4701",

    WithdrawalHandler: "0x08277494e203c43360056CDf07Bb2376dfc5E35a",
    GlvWithdrawalHandler: "0x2aE15fcF26D07a67A8B7b93260247FdC6ab06EdB",
    SwapHandler: "0x40586298d8a00Fa9434f51070B7dfeb085C29D4a",
    GelatoRelayRouter: "0xE9f7E49F7304D36Aae146B5Af7cE6f9421Dac2CF",
    SubaccountGelatoRelayRouter: "0x4fe335118106542DeD0748Eebbf276dD92F386e3",

    MultichainClaimsRouter: "0xd9e34687F82602780a277F891f9a33B9A1F9291e",
    MultichainGlvRouter: "0x13BF6A53C2aBc86b080d3E6f500d7c209F73dc82",
    MultichainGmRouter: "0xC7fC0698774b4C704aCD5521368dA5BeB397289E",
    MultichainOrderRouter: "0x1c9d9BF1286Ea617a4eFbCf4f0B2b4A160269229",
    MultichainSubaccountRouter: "0x96bE3cbFfbCeb1020ddfE5689807b8C20c3659C0",
    MultichainTransferRouter: "0xcD11f8277Faca1c906cB13e2447cDC9fed1d3B39",
    MultichainVault: "0x6D5F3c723002847B009D07Fe8e17d6958F153E4e",
    LayerZeroProvider: "0x1eEd675410879BDd9BF7f595d944F1b732019470",

    ChainlinkPriceFeedProvider: "0x86E284921273E1442f32ebd1b567Ce988Cf50dfE",
    ClaimHandler: "0xE08885EA7860f19e5fb2AECbA892e8A6BA505C86",

    OrderChangeHandler: "0x965952644fDCb8BeE9Db2Ce0A3B1506Ffe4B6D19",
    OrderChangeRouter: "0x89edC4e8e14466Ead5BdF4Eee227eeeF1C11C9d5",
    GelatoRelayOrderChangeRouter: "0xf2908C889d251D57942e87a5263E4feD18bbC31D",
    SubaccountGelatoRelayOrderChangeRouter: "0xF191C2bB2792AFC98A1f9E499DA96763feE1e7C2",
    MultichainOrderChangeRouter: "0xc68867745c73c54F5726a1f23dC9A89721D31A15",
    MultichainSubaccountOrderChangeRouter: "0x3D8c4Dd348cD69865842F58F6EA8DF5D5906b30D",

    // External
    ExternalHandler: "0xD149573a098223a9185433290a5A5CDbFa54a8A9",
    KyberSwapRouter: "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5",
    Multicall: "0x50474CAe810B316c294111807F94F9f48527e7F8",
    ArbitrumNodeInterface: zeroAddress,
    LayerZeroEndpoint: "0x1a44076050125825900e736c501f859c50fE728c",
  },
  [MEGAETH]: {
    // Synthetics
    DataStore: "0xE43C7B694f6b652a9F4A0f275C008d18758Dce35",
    EventEmitter: "0xAf2E131d483cedE068e21a9228aD91E623a989C2",
    SubaccountRouter: "0xe6550Bc32d08e28F9b20bFB1944551E538D7De4c",
    ExchangeRouter: "0x048Ee03a103d5caA06704634139495Da08E62Fd8",
    DepositVault: "0x8231A60862F9b0bA93fFA050c0E94AC902D901d2",
    WithdrawalVault: "0x0Ec53dda9676219dE63eC703212219b07811F33C",
    OrderVault: "0xD5AE04762E2afb1506695b3F36286EBE7B0E6772",
    ShiftVault: "0xC255c70b50623054CADbAD9A02E1CFE73d286666",

    SyntheticsReader: "0x12c4E1A499f2fFcB55683F682549049e29d70Cba",
    SyntheticsRouter: "0x1eAfB14236C489C28845EC04F78DECA5Fb9879Aa",

    SimulationRouter: "0x79B6Bf52D49d215724951c5a9A541f8A2Ee165Bc",

    GlvReader: "0xE08885EA7860f19e5fb2AECbA892e8A6BA505C86",
    GlvRouter: "0xF4706575f9241a07Af27E357Cac5149eac0A0AC7",
    GlvVault: "0x52e4875EB5603d21912d30A1dBA6B0B97192459A",

    WithdrawalHandler: "0x5d32554D609B96439d751AbAa4e4146D3f2016a6",
    GlvWithdrawalHandler: "0x08277494e203c43360056CDf07Bb2376dfc5E35a",
    SwapHandler: "0xF6Ba2B1a33c5bdA5D7Cd5FD971E859430F465719",
    GelatoRelayRouter: "0xd34f5ce2a26c6B67892ef633877e381Aba4f66c5",
    SubaccountGelatoRelayRouter: "0x5B8c1B498CCDDCAad36B5C81e48D773Ad338145D",

    MultichainClaimsRouter: "0xDA1C23829B8c9c0F5F4de04B763D64BDcb62BCC4",
    MultichainGlvRouter: "0x23E7bC6069A0336F96ea2b3EB93d6A86CE432E16",
    MultichainGmRouter: "0xBF877cB8E1e8B82e23Eb7c64CfD941a2a739f94a",
    MultichainOrderRouter: "0x61F8cA02B89360b5860aa6840E5c043b319DF693",
    MultichainSubaccountRouter: "0x9456C4E4D7b443D040318DD1225c15D49ec14562",
    MultichainTransferRouter: "0xd5F5F52A580787898B1c5491f48568bC9fAa9753",
    MultichainVault: "0xd6922E889cE4CF14e59427F20e7d857ff81A5A9D",
    LayerZeroProvider: "0xC7fC0698774b4C704aCD5521368dA5BeB397289E",

    ChainlinkPriceFeedProvider: "0xaD3051cB1aE3a86b335f12A9a41BD4d995a137ea",
    ClaimHandler: "0xb6B860bc82296FC87954FcfB9C6A521a4BD1Da4b",

    // External
    ExternalHandler: "0xa7EE2737249e0099906cB079BCEe85f0bbd837d4",
    KyberSwapRouter: "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5",
    Multicall: "0xF516BC01c50eebdBad4d7E506c8f690ae8EAFc52",
    LayerZeroEndpoint: "0x6F475642a6e85809B1c36Fa62763669b1b48DD5B",
    ArbitrumNodeInterface: zeroAddress,

    Vault: zeroAddress,
    Reader: zeroAddress,
    PositionRouter: zeroAddress,
    ReferralStorage: "0xAd917849372eaEF498E982F90bA6459a43ecbd31",
    VaultReader: zeroAddress,
    GlpManager: zeroAddress,
    RewardRouter: zeroAddress,
    RewardRouterV3: zeroAddress,
    RewardReader: zeroAddress,
    GlpRewardRouter: zeroAddress,
    StakedGmxTracker: zeroAddress,
    FeeGmxTracker: zeroAddress,
    GLP: zeroAddress,
    GMX: zeroAddress,
    ES_GMX: zeroAddress,
    BN_GMX: zeroAddress,
    USDG: zeroAddress,
    BonusGmxTracker: zeroAddress,
    StakedGlpTracker: zeroAddress,
    FeeGlpTracker: zeroAddress,
    ExtendedGmxTracker: zeroAddress,
    StakedGmxDistributor: zeroAddress,
    StakedGlpDistributor: zeroAddress,
    GmxVester: zeroAddress,
    GlpVester: zeroAddress,
    AffiliateVester: zeroAddress,
    OrphanRatioVester: zeroAddress,
    RatioVesterReader: zeroAddress,
    Router: zeroAddress,
    GovToken: zeroAddress,
    ES_GMX_IOU: zeroAddress,
    OrderBook: zeroAddress,
    UniswapGmxEthPool: zeroAddress,

    // megaeth specific
    NATIVE_TOKEN: "0x4200000000000000000000000000000000000006",
  },

  [AVALANCHE_FUJI]: {
    // V1
    Vault: zeroAddress,
    Router: zeroAddress,
    VaultReader: zeroAddress,
    Reader: zeroAddress,
    GlpManager: zeroAddress,
    RewardRouter: zeroAddress,
    RewardRouterV3: zeroAddress,
    RewardReader: zeroAddress,
    GlpRewardRouter: zeroAddress,
    NATIVE_TOKEN: "0x1D308089a2D1Ced3f1Ce36B1FcaF815b07217be3",
    GLP: zeroAddress,
    GMX: zeroAddress,
    ES_GMX: zeroAddress,
    BN_GMX: zeroAddress,
    USDG: zeroAddress,
    ES_GMX_IOU: zeroAddress,

    StakedGmxTracker: zeroAddress,
    BonusGmxTracker: zeroAddress,
    FeeGmxTracker: zeroAddress,
    StakedGlpTracker: zeroAddress,
    FeeGlpTracker: zeroAddress,
    ExtendedGmxTracker: zeroAddress,

    StakedGmxDistributor: zeroAddress,
    StakedGlpDistributor: zeroAddress,

    GmxVester: zeroAddress,
    GlpVester: zeroAddress,
    AffiliateVester: zeroAddress,
    OrphanRatioVester: zeroAddress,
    RatioVesterReader: zeroAddress,

    PositionRouter: zeroAddress,

    TraderJoeGmxAvaxPool: zeroAddress,
    ReferralStorage: "0x192e82A18a4ab446dD9968f055431b60640B155D",

    // Synthetics
    DataStore: "0xEA1BFb4Ea9A412dCCd63454AbC127431eBB0F0d4",
    EventEmitter: "0xc67D98AC5803aFD776958622CeEE332A0B2CabB9",
    ExchangeRouter: "0x0a458C96Ac0B2a130DA4BdF1aAdD4cb7Be036d11",
    SubaccountRouter: "0xD5EE3ECAF5754CE5Ff74847d0caf094EBB12ed5e",
    DepositVault: "0x2964d242233036C8BDC1ADC795bB4DeA6fb929f2",
    WithdrawalVault: "0x74d49B6A630Bf519bDb6E4efc4354C420418A6A2",
    OrderVault: "0x25D23e8E655727F2687CC808BB9589525A6F599B",
    ShiftVault: "0x257D0EA0B040E2Cd1D456fB4C66d7814102aD346",
    SyntheticsReader: "0xf82Cc6EB57F8FF86bc5c5e90B8BA83DbBFB517eE",
    SyntheticsRouter: "0x5e7d61e4C52123ADF651961e4833aCc349b61491",

    GlvReader: "0xdeaC9ea3c72C102f2a9654b8E1A14Ef86Cdd3146",
    GlvRouter: "0x6B6595389A0196F882C0f66CB1F401f1D24afEdC",
    GlvVault: "0x76f93b5240DF811a3fc32bEDd58daA5784e46C96",

    WithdrawalHandler: "0xe80Fea80cA767a105A65D67bFA970ecF1B4e9127",
    GlvWithdrawalHandler: "0x96B5e762a9116982b90AaE3500e21C294069955d",
    SwapHandler: "0x047FCF23F3260Ae5947c2a3E0cEEcFe8737081Ea",
    GelatoRelayRouter: "0xC2917611f422b1624D7316375690B532c149F54b",
    SubaccountGelatoRelayRouter: "0x9022ADce7c964852475aB0de801932BaDEB0C765",

    MultichainClaimsRouter: "0xa080c3E026467E1fa6E76D29A057Bf1261a4ec86",
    MultichainGlvRouter: "0x5060A75868ca21A54C650a70E96fa92405831b15",
    MultichainGmRouter: "0xe32632F65198eF3080ccDe22A6d23819203dBc42",
    MultichainOrderRouter: "0x6169DD9Bc75B1d4B7138109Abe58f5645BA6B8fE",
    MultichainSubaccountRouter: "0xa51181CC37D23d3a4b4B263D2B54e1F34B834432",
    MultichainTransferRouter: "0x0bD6966B894D9704Ce540babcd425C93d2BD549C",
    MultichainVault: "0xFd86A5d9D6dF6f0cB6B0e6A18Bea7CB07Ada4F79",
    LayerZeroProvider: "0xdaa9194bFD143Af71A8d2cFc8F2c0643094a77C5",

    ChainlinkPriceFeedProvider: "0x2e149AbC99cDC98FB0207d6F184DC323CEBB955B",
    ClaimHandler: "0x01D68cf13B8f67b041b8D565931e1370774cCeBd",

    // External
    KyberSwapRouter: zeroAddress,
    ExternalHandler: "0x0d9F90c66C392c4d0e70EE0d399c43729B942512",
    Multicall: "0x966D1F5c54a714C6443205F0Ec49eEF81F10fdfD",
    ArbitrumNodeInterface: zeroAddress,
    LayerZeroEndpoint: "0x6EDCE65403992e310A62460808c4b910D972f10f",
  },

  [ARBITRUM_SEPOLIA]: {
    // Synthetics
    DataStore: "0xCF4c2C4c53157BcC01A596e3788fFF69cBBCD201",
    EventEmitter: "0xa973c2692C1556E1a3d478e745e9a75624AEDc73",
    ExchangeRouter: "0x3Fb6d5429612588510341eA60AacC282dB264295",
    SubaccountRouter: "0xb72922b646d617515ED68A30a63Fe88B51277858",
    DepositVault: "0x809Ea82C394beB993c2b6B0d73b8FD07ab92DE5A",
    WithdrawalVault: "0x7601c9dBbDCf1f5ED1E7Adba4EFd9f2cADa037A5",
    OrderVault: "0x1b8AC606de71686fd2a1AEDEcb6E0EFba28909a2",
    ShiftVault: "0x6b6F9B7B9a6b69942DAE74FB95E694ec277117af",
    SyntheticsReader: "0x1543f5e73b9d329d7DE25ADC98120F13D29bC53b",
    SyntheticsRouter: "0x72F13a44C8ba16a678CAD549F17bc9e06d2B8bD2",

    SimulationRouter: "0x94dF25454a27237b51b72E91A41076a40b4bF3dE",

    GlvReader: "0xdC1d1039Dc78B82Ef5e3F6F7461a30b21082FD93",
    GlvRouter: "0x15bCdc0F55083D359dDACe542F807Ba93ba4661B",
    GlvVault: "0x40bD50de0977c68ecB958ED4A065E14E1091ce64",

    WithdrawalHandler: "0xF9Ca86a01F6ADBba136ACEb06AC5D8568f1DC4E8",
    GlvWithdrawalHandler: "0x665690da3B03FDe81C9B3CDCB189642DdF6CB611",
    SwapHandler: "0x3f19AeDAA116c35573413C581be3B9b82708090b",
    GelatoRelayRouter: "0x0384909F08B93EB7B8Bf7c1a0b0B1c2F50233aea",
    SubaccountGelatoRelayRouter: "0x842826C68d52Cd54b2C2Dee539C84d5249e02CA0",

    MultichainClaimsRouter: "0xc79199213ca050ad02B07394eD2aE95257C1FF31",
    MultichainGlvRouter: "0xb86aC18dEB4C16364820C5D7BEf76496B391bfc5",
    MultichainGmRouter: "0x29155BFBFDe3f3a191ae6999C83cF96c7d3DD0F4",
    MultichainOrderRouter: "0xf41C2ad38b78Ab4661093947F58179CAaCf84FB5",
    MultichainSubaccountRouter: "0x43998d11d3C2703022d213A0888320C477d09C0d",
    MultichainTransferRouter: "0xA51c25bE642429e6B6316075a22f11DA6a2e57E8",
    MultichainVault: "0xCd46EF5ed7d08B345c47b5a193A719861Aa2CD91",
    LayerZeroProvider: "0x3b67943bFB5aEdF411f509924EF9D2225332A62A",

    ChainlinkPriceFeedProvider: "0x7780E11552D5d070f971C5683466F9eB110afF32",
    ReferralStorage: "0xBbCdA58c228Bb29B5769778181c81Ac8aC546c11",
    ClaimHandler: "0x511512C6dbD5fFC0c4f1A14E5f4De66D2BAF2d3E",

    // 2.2.2 delayed order changes: a chain without these keeps cancels and edits on the routers above
    OrderChangeHandler: "0x6281619aBFE960E23614400f617E5A531AA3eABd",
    OrderChangeRouter: "0xD6DA84844c07FCCEf9bF5a7C55290DCD3E02Aa5d",
    GelatoRelayOrderChangeRouter: "0x0848d9af1d225246289d2e2D01E4e6ecCDe54b89",
    SubaccountGelatoRelayOrderChangeRouter: "0xE5F37d9F651DCaA44C5a8443380e8c99a3B44A93",
    MultichainOrderChangeRouter: "0xaFCC976319E2eefaf5a9Ee59f5D41Ed7ecC521fF",
    MultichainSubaccountOrderChangeRouter: "0x2dB03cd4ff4C9B59b478497DD56cB3a3632bba10",

    // External
    Multicall: "0xD84793ae65842fFac5C20Ab8eaBD699ea1FC79F3",
    NATIVE_TOKEN: "0x980B62Da83eFf3D4576C647993b0c1D7faf17c73",
    LayerZeroEndpoint: "0x6EDCE65403992e310A62460808c4b910D972f10f",
    ArbitrumNodeInterface: "0x00000000000000000000000000000000000000C8",
    ArbSys: "0x0000000000000000000000000000000000000064",
    ExternalHandler: zeroAddress,

    GLP: zeroAddress,
    GMX: zeroAddress,
    ES_GMX: zeroAddress,
    BN_GMX: zeroAddress,
    USDG: zeroAddress,
    ES_GMX_IOU: zeroAddress,
    KyberSwapRouter: zeroAddress,
    Vault: zeroAddress,
    PositionRouter: zeroAddress,
    RewardRouter: zeroAddress,
    RewardRouterV3: zeroAddress,
    StakedGmxTracker: zeroAddress,
    BonusGmxTracker: zeroAddress,
    FeeGmxTracker: zeroAddress,
    StakedGlpTracker: zeroAddress,
    FeeGlpTracker: zeroAddress,
    ExtendedGmxTracker: zeroAddress,
    StakedGmxDistributor: zeroAddress,
    StakedGlpDistributor: zeroAddress,
    GmxVester: zeroAddress,
    GlpVester: zeroAddress,
    AffiliateVester: zeroAddress,
    OrphanRatioVester: zeroAddress,
    RatioVesterReader: zeroAddress,
    Router: zeroAddress,
    VaultReader: zeroAddress,
    Reader: zeroAddress,
    GlpManager: zeroAddress,
    RewardReader: zeroAddress,
    GlpRewardRouter: zeroAddress,
  },
};

type ExtractContractNames<T extends object> = {
  [K in keyof T]: keyof T[K];
}[keyof T];

export type ContractName = ExtractContractNames<typeof CONTRACTS>;

export function isContractsV2_2_1(chainId: number): boolean {
  return chainId === ARBITRUM_SEPOLIA || chainId === MEGAETH || chainId === ARBITRUM || chainId === AVALANCHE;
}

export function getContract(chainId: ContractsChainId, name: ContractName): Address {
  if (!CONTRACTS[chainId]) {
    throw new Error(`Unknown chainId ${chainId}`);
  }

  if (!CONTRACTS[chainId][name]) {
    throw new Error(`Unknown contract "${name}" for chainId ${chainId}`);
  }

  return CONTRACTS[chainId][name];
}

export function tryGetContract(chainId: ContractsChainId, name: ContractName): Address | undefined {
  try {
    return getContract(chainId, name);
  } catch (e) {
    return undefined;
  }
}
