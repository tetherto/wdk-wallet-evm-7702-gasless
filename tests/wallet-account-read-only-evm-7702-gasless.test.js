import { beforeEach, describe, expect, jest, test } from '@jest/globals'
import { Interface, ZeroAddress } from 'ethers'
import { NoSuchElementError, ValueError } from '@tetherto/wdk-wallet'
import { ConfigurationError } from '../src/errors.js'

const ADDRESS = '0x405005C7c4422390F4B334F64Cf20E0b767131d0'
const SPENDER = '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd'
const TOKEN_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7'

const DUMMY_BALANCE = 1_000_000_000_000_000_000n
const DUMMY_TOKEN_BALANCE = 1_000_000n
const DUMMY_ALLOWANCE = 500_000n

const DUMMY_USER_OP_HASH = '0xabc123def456abc123def456abc123def456abc123def456abc123def456abc1'
const DUMMY_TX_HASH = '0xdef456abc123def456abc123def456abc123def456abc123def456abc123def4'

const DUMMY_USER_OP_RECEIPT = {
  userOpHash: DUMMY_USER_OP_HASH,
  success: true,
  actualGasCost: 42_000_000_000_000n,
  receipt: {
    transactionHash: DUMMY_TX_HASH
  }
}

const DUMMY_TX_RECEIPT = {
  hash: DUMMY_TX_HASH,
  blockNumber: 12345,
  status: 1,
  gasUsed: 21000n
}

const DUMMY_EVM_TX_INFO = {
  hash: DUMMY_TX_HASH,
  finality: 'confirmed',
  success: true,
  block: 12345,
  fee: 21_000n * 3_000_000_000n,
  confirmations: 3,
  receipt: DUMMY_TX_RECEIPT
}

const SPONSORED_CONFIG = {
  provider: 'https://dummy-provider.url/',
  delegationAddress: '0xe6Cae83BdE06E4c305530e199D7217f42808555B',
  bundlerUrl: 'https://dummy-bundler.url/',
  isSponsored: true
}

const PAYMASTER_TOKEN_CONFIG = {
  provider: 'https://dummy-provider.url/',
  delegationAddress: '0xe6Cae83BdE06E4c305530e199D7217f42808555B',
  bundlerUrl: 'https://dummy-bundler.url/',
  paymasterAddress: '0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402',
  paymasterToken: { address: TOKEN_ADDRESS }
}

const DUMMY_SPONSORED_OP = {
  sender: ADDRESS,
  nonce: 0n,
  callData: '0x',
  callGasLimit: 50_000n,
  verificationGasLimit: 100_000n,
  preVerificationGas: 30_000n,
  paymasterVerificationGasLimit: 20_000n,
  paymasterPostOpGasLimit: 10_000n,
  maxFeePerGas: 10_000_000_000n,
  maxPriorityFeePerGas: 1_000_000_000n,
  paymaster: '0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402',
  signature: '0x'
}

const actualWalletEvm = await import('@tetherto/wdk-wallet-evm')
const actualAk = await import('abstractionkit')

const V08_DELEGATION_ADDRESS = actualAk.Simple7702Account.DEFAULT_DELEGATEE_ADDRESS
const V09_DELEGATION_ADDRESS = actualAk.Simple7702AccountV09.DEFAULT_DELEGATEE_ADDRESS

const getBalanceMock = jest.fn()
const getTokenBalanceMock = jest.fn()
const getTokenBalancesMock = jest.fn()
const getAllowanceMock = jest.fn()
const evmGetTransactionReceiptMock = jest.fn()
const evmGetTransactionMock = jest.fn()
const verifyMock = jest.fn()
const verifyTypedDataMock = jest.fn()
const getNetworkMock = jest.fn()

const WalletAccountReadOnlyEvmMock = jest.fn().mockImplementation(() => ({
  getBalance: getBalanceMock,
  getTokenBalance: getTokenBalanceMock,
  getTokenBalances: getTokenBalancesMock,
  getAllowance: getAllowanceMock,
  getTransactionReceipt: evmGetTransactionReceiptMock,
  getTransaction: evmGetTransactionMock,
  verify: verifyMock,
  verifyTypedData: verifyTypedDataMock,
  _provider: { getNetwork: getNetworkMock }
}))

Object.defineProperties(WalletAccountReadOnlyEvmMock, Object.getOwnPropertyDescriptors(actualWalletEvm.WalletAccountReadOnlyEvm))

jest.unstable_mockModule('@tetherto/wdk-wallet-evm', () => ({
  ...actualWalletEvm,
  WalletAccountReadOnlyEvm: WalletAccountReadOnlyEvmMock
}))

const getUserOperationReceiptMock = jest.fn()
const getUserOperationByHashMock = jest.fn()
const createUserOperationMock = jest.fn()
const createPaymasterUserOperationMock = jest.fn()
const sendJsonRpcRequestMock = jest.fn()
const getDelegatedAddressMock = jest.fn()

const JsonRpcNodeMock = {
  from: jest.fn(() => ({ getDelegatedAddress: getDelegatedAddressMock }))
}

const BundlerMock = jest.fn().mockImplementation(() => ({
  getUserOperationReceipt: getUserOperationReceiptMock,
  getUserOperationByHash: getUserOperationByHashMock
}))

const Simple7702AccountMock = jest.fn().mockImplementation(() => ({
  createUserOperation: createUserOperationMock
}))

Simple7702AccountMock.DEFAULT_DELEGATEE_ADDRESS = V08_DELEGATION_ADDRESS

const Simple7702AccountV09Mock = jest.fn().mockImplementation(() => ({
  createUserOperation: createUserOperationMock
}))

Simple7702AccountV09Mock.DEFAULT_DELEGATEE_ADDRESS = V09_DELEGATION_ADDRESS

const Erc7677PaymasterMock = jest.fn().mockImplementation(() => ({
  createPaymasterUserOperation: createPaymasterUserOperationMock
}))

jest.unstable_mockModule('abstractionkit', () => ({
  ...actualAk,
  Bundler: BundlerMock,
  Simple7702Account: Simple7702AccountMock,
  Simple7702AccountV09: Simple7702AccountV09Mock,
  Erc7677Paymaster: Erc7677PaymasterMock,
  JsonRpcNode: JsonRpcNodeMock,
  sendJsonRpcRequest: sendJsonRpcRequestMock
}))

const { WalletAccountReadOnlyEvm7702Gasless } = await import('../index.js')

describe('@tetherto/wdk-wallet-evm-7702-gasless', () => {
  describe('WalletAccountReadOnlyEvm7702Gasless', () => {
    let account

    beforeEach(() => {
      jest.clearAllMocks()

      getNetworkMock.mockResolvedValue({ chainId: 1n })

      sendJsonRpcRequestMock.mockImplementation(async (_rpc, method) => {
        if (method === 'eth_chainId') return '0x1'
        if (method === 'eth_gasPrice') return '0x174876e800'
        if (method === 'eth_maxPriorityFeePerGas') return '0x77359400'
        return '0x0'
      })
      createUserOperationMock.mockResolvedValue({ ...DUMMY_SPONSORED_OP })
      createPaymasterUserOperationMock.mockResolvedValue({ userOperation: { ...DUMMY_SPONSORED_OP } })
      getDelegatedAddressMock.mockResolvedValue(PAYMASTER_TOKEN_CONFIG.delegationAddress)

      account = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, SPONSORED_CONFIG)
    })

    describe('constructor', () => {
      test('should successfully initialize a read-only account for the given address', async () => {
        const address = await account.getAddress()

        expect(address).toBe(ADDRESS)
      })

      test('should throw if provider is missing', () => {
        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, provider: undefined }))
          .toThrow('Missing required configuration field: provider.')
      })

      test('should throw if bundlerUrl is missing', () => {
        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, bundlerUrl: undefined }))
          .toThrow('Missing required configuration field: bundlerUrl.')
      })

      test('should throw if delegationAddress is missing', () => {
        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, delegationAddress: undefined }))
          .toThrow('Missing required configuration field: delegationAddress.')
      })

      test('should throw if token-paymaster paymasterAddress is missing', () => {
        const config = { ...PAYMASTER_TOKEN_CONFIG }
        delete config.paymasterAddress

        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, config))
          .toThrow('Missing required paymaster token configuration fields: paymasterAddress.')
      })

      test('should throw if neither isSponsored nor paymasterToken is set', () => {
        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, isSponsored: undefined }))
          .toThrow('Missing required paymaster token configuration fields: paymasterToken.')
      })

      test('should throw if entryPointVersion is not a supported version', () => {
        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, entryPointVersion: '0.7' }))
          .toThrow("The 'entryPointVersion' option must be one of '0.8', '0.9'; received 0.7.")
      })

      test('should throw if delegationAddress is the v0.9 implementation while running on v0.8', () => {
        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, delegationAddress: V09_DELEGATION_ADDRESS }))
          .toThrow(`The 'delegationAddress' option (${V09_DELEGATION_ADDRESS}) is the reference implementation for EntryPoint v0.9, but the 'entryPointVersion' option is '0.8'.`)
      })

      test('should throw if delegationAddress is the v0.8 implementation while running on v0.9', () => {
        expect(() => new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, entryPointVersion: '0.9' }))
          .toThrow(`The 'delegationAddress' option (${V08_DELEGATION_ADDRESS}) is the reference implementation for EntryPoint v0.8, but the 'entryPointVersion' option is '0.9'.`)
      })

      test('should accept a delegationAddress that is not a reference implementation on any version', () => {
        const CUSTOM_DELEGATION_ADDRESS = '0x1111111111111111111111111111111111111111'

        const v08Account = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, delegationAddress: CUSTOM_DELEGATION_ADDRESS })
        const v09Account = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, entryPointVersion: '0.9', delegationAddress: CUSTOM_DELEGATION_ADDRESS })

        expect(v08Account).toBeInstanceOf(WalletAccountReadOnlyEvm7702Gasless)
        expect(v09Account).toBeInstanceOf(WalletAccountReadOnlyEvm7702Gasless)
      })
    })

    describe('entryPointVersion', () => {
      const EXCHANGE_RATE = 2_000_000_000_000_000_000n

      beforeEach(() => {
        sendJsonRpcRequestMock.mockImplementation(async (_rpc, method) => {
          if (method === 'eth_chainId') return '0x1'
          if (method === 'eth_gasPrice') return '0x174876e800'
          if (method === 'eth_maxPriorityFeePerGas') return '0x77359400'
          if (method === 'pm_supportedERC20Tokens') {
            return {
              tokens: [{
                address: TOKEN_ADDRESS,
                exchangeRate: '0x' + EXCHANGE_RATE.toString(16)
              }]
            }
          }
          return '0x0'
        })
      })

      test('should build the smart account on EntryPoint v0.8 when no version is configured', async () => {
        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)

        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(Simple7702AccountMock).toHaveBeenCalledWith(ADDRESS, {
          entrypointAddress: actualAk.ENTRYPOINT_V8,
          delegateeAddress: V08_DELEGATION_ADDRESS
        })
        expect(Simple7702AccountV09Mock).not.toHaveBeenCalled()
        expect(sendJsonRpcRequestMock).toHaveBeenCalledWith(
          PAYMASTER_TOKEN_CONFIG.bundlerUrl,
          'pm_supportedERC20Tokens',
          [actualAk.ENTRYPOINT_V8]
        )
      })

      test('should build the smart account on EntryPoint v0.9 when the version is set to 0.9', async () => {
        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, {
          ...PAYMASTER_TOKEN_CONFIG,
          entryPointVersion: '0.9',
          delegationAddress: V09_DELEGATION_ADDRESS
        })

        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(Simple7702AccountV09Mock).toHaveBeenCalledWith(ADDRESS, {
          entrypointAddress: actualAk.ENTRYPOINT_V9,
          delegateeAddress: V09_DELEGATION_ADDRESS
        })
        expect(Simple7702AccountMock).not.toHaveBeenCalled()
        expect(sendJsonRpcRequestMock).toHaveBeenCalledWith(
          PAYMASTER_TOKEN_CONFIG.bundlerUrl,
          'pm_supportedERC20Tokens',
          [actualAk.ENTRYPOINT_V9]
        )
      })

      test('should request the pimlico token quote for the configured EntryPoint version', async () => {
        const PIMLICO_BUNDLER = 'https://api.pimlico.io/v2/1/rpc?apikey=test'

        sendJsonRpcRequestMock.mockImplementation(async (_rpc, method) => {
          if (method === 'eth_chainId') return '0x1'
          if (method === 'pimlico_getUserOperationGasPrice') {
            return { fast: { maxFeePerGas: '0x174876e800', maxPriorityFeePerGas: '0x77359400' } }
          }
          if (method === 'pimlico_getTokenQuotes') {
            return { quotes: [{ exchangeRate: '0x' + EXCHANGE_RATE.toString(16) }] }
          }
          return '0x0'
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, {
          ...PAYMASTER_TOKEN_CONFIG,
          bundlerUrl: PIMLICO_BUNDLER,
          entryPointVersion: '0.9',
          delegationAddress: V09_DELEGATION_ADDRESS
        })

        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(sendJsonRpcRequestMock).toHaveBeenCalledWith(
          PIMLICO_BUNDLER,
          'pimlico_getTokenQuotes',
          [{ tokens: [TOKEN_ADDRESS] }, actualAk.ENTRYPOINT_V9, '0x1']
        )
      })

      test('should resolve the version from a subclass override rather than from the configuration', async () => {
        const CUSTOM_DELEGATION_ADDRESS = '0x2222222222222222222222222222222222222222'

        class NegotiatingAccount extends WalletAccountReadOnlyEvm7702Gasless {
          async _getEntryPointVersion () {
            return '0.9'
          }
        }

        const pmAccount = new NegotiatingAccount(ADDRESS, {
          ...PAYMASTER_TOKEN_CONFIG,
          delegationAddress: CUSTOM_DELEGATION_ADDRESS
        })

        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(Simple7702AccountV09Mock).toHaveBeenCalledWith(ADDRESS, {
          entrypointAddress: actualAk.ENTRYPOINT_V9,
          delegateeAddress: CUSTOM_DELEGATION_ADDRESS
        })
        expect(sendJsonRpcRequestMock).toHaveBeenCalledWith(
          PAYMASTER_TOKEN_CONFIG.bundlerUrl,
          'pm_supportedERC20Tokens',
          [actualAk.ENTRYPOINT_V9]
        )
      })
    })

    describe('_getChainId', () => {
      const TRANSACTION = { to: SPENDER, value: 1, data: '0x' }

      test('should throw if the provider reports a chain other than the configured chainId', async () => {
        // sendJsonRpcRequestMock answers eth_chainId with 0x1 (mainnet).
        const mismatched = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...PAYMASTER_TOKEN_CONFIG, chainId: 137 })

        await expect(mismatched.quoteSendTransaction(TRANSACTION))
          .rejects.toThrow(new ConfigurationError('Provider is on chain 1 but the wallet is configured for chain 137'))
        expect(createUserOperationMock).not.toHaveBeenCalled()
        expect(createPaymasterUserOperationMock).not.toHaveBeenCalled()
      })

      test('should return the chain id when it matches the configured chainId', async () => {
        const matched = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, { ...SPONSORED_CONFIG, chainId: 1 })

        await expect(matched._getChainId()).resolves.toBe(1n)
      })

      test('should not enforce a chain when chainId is omitted from the config', async () => {
        await expect(account._getChainId()).resolves.toBe(1n)
      })

      test('should read the chain id from the provider only once', async () => {
        sendJsonRpcRequestMock.mockClear()

        await account._getChainId()
        await account._getChainId()

        const chainIdCalls = sendJsonRpcRequestMock.mock.calls.filter(([, method]) => method === 'eth_chainId')
        expect(chainIdCalls).toHaveLength(1)
      })
    })

    describe('getBalance', () => {
      test('should return the correct balance of the account', async () => {
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)

        const balance = await account.getBalance()

        expect(balance).toBe(DUMMY_BALANCE)
        expect(getBalanceMock).toHaveBeenCalled()
      })
    })

    describe('getTokenBalance', () => {
      test('should return the correct token balance', async () => {
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)

        const balance = await account.getTokenBalance(TOKEN_ADDRESS)

        expect(balance).toBe(DUMMY_TOKEN_BALANCE)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(TOKEN_ADDRESS)
      })
    })

    describe('getTokenBalances', () => {
      test('should return the correct token balances for multiple tokens', async () => {
        const SECOND_TOKEN_ADDRESS = '0xa0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
        const DUMMY_BALANCES = {
          [TOKEN_ADDRESS]: DUMMY_TOKEN_BALANCE,
          [SECOND_TOKEN_ADDRESS]: 2_000_000n
        }

        getTokenBalancesMock.mockResolvedValue(DUMMY_BALANCES)

        const balances = await account.getTokenBalances([TOKEN_ADDRESS, SECOND_TOKEN_ADDRESS])

        expect(balances).toEqual(DUMMY_BALANCES)
        expect(getTokenBalancesMock).toHaveBeenCalledWith([TOKEN_ADDRESS, SECOND_TOKEN_ADDRESS])
      })
    })

    describe('getPaymasterTokenBalance', () => {
      test('should return the paymaster token balance', async () => {
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        const balance = await pmAccount.getPaymasterTokenBalance()

        expect(balance).toBe(DUMMY_TOKEN_BALANCE)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(TOKEN_ADDRESS)
      })

      test('should throw if paymaster token is not configured', async () => {
        await expect(account.getPaymasterTokenBalance())
          .rejects.toThrow('Paymaster token is not configured.')
      })
    })

    describe('getAllowance', () => {
      test('should return the correct allowance', async () => {
        getAllowanceMock.mockResolvedValue(DUMMY_ALLOWANCE)

        const allowance = await account.getAllowance(TOKEN_ADDRESS, SPENDER)

        expect(allowance).toBe(DUMMY_ALLOWANCE)
        expect(getAllowanceMock).toHaveBeenCalledWith(TOKEN_ADDRESS, SPENDER)
      })
    })

    describe('quoteSendTransaction', () => {
      test('should reject a per-call delegationAddress other than the account\'s', async () => {
        await expect(account.quoteSendTransaction(
          { to: SPENDER, value: 1, data: '0x' },
          { delegationAddress: '0x1111111111111111111111111111111111111111' }
        )).rejects.toThrow("The 'delegationAddress' option can only be set when the account is created.")
        expect(createUserOperationMock).not.toHaveBeenCalled()
      })

      test('should re-validate the merged config when a per-call override is provided', async () => {
        await expect(account.quoteSendTransaction(
          { to: SPENDER, value: 1, data: '0x' },
          { isSponsored: false }
        )).rejects.toThrow('Missing required paymaster token configuration fields: paymasterToken.')
      })

      test('should return zero fee for sponsored transactions', async () => {
        const TRANSACTION = { to: SPENDER, value: 1, data: '0x' }

        const { fee } = await account.quoteSendTransaction(TRANSACTION)

        expect(fee).toBe(0n)
      })

      test('should return the fee in paymaster token base units for non-sponsored transactions', async () => {
        const DUMMY_TOKEN_COST = 500_000n

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        const { fee } = await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(fee).toBe(600_000n)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          PAYMASTER_TOKEN_CONFIG.bundlerUrl,
          { token: TOKEN_ADDRESS },
          { approveAmountPercentageMultiplier: 20 }
        )
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })

      test('should estimate with an unsigned eip-7702 authorization when the account is not delegated yet', async () => {
        getDelegatedAddressMock.mockResolvedValue(null)

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        const { fee } = await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(fee).toBe(600_000n)
        expect(getDelegatedAddressMock).toHaveBeenCalledWith(ADDRESS)

        const createOverrides = createUserOperationMock.mock.calls[0][3]
        expect(createOverrides.eip7702Auth).toEqual({
          chainId: 1n,
          address: PAYMASTER_TOKEN_CONFIG.delegationAddress
        })
      })

      test('should estimate with an unsigned eip-7702 authorization when the account is delegated to another address', async () => {
        getDelegatedAddressMock.mockResolvedValue('0x1111111111111111111111111111111111111111')

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        const createOverrides = createUserOperationMock.mock.calls[0][3]
        expect(createOverrides.eip7702Auth).toEqual({
          chainId: 1n,
          address: PAYMASTER_TOKEN_CONFIG.delegationAddress
        })
      })

      test('should not add an eip-7702 authorization when the account is already delegated', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        const createOverrides = createUserOperationMock.mock.calls[0][3]
        expect(createOverrides).not.toHaveProperty('eip7702Auth')
      })

      test('should propagate non-AbstractionKitError errors from createPaymasterUserOperation', async () => {
        const otherError = new Error('boom')
        createPaymasterUserOperationMock.mockRejectedValue(otherError)

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)

        await expect(pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' }))
          .rejects.toThrow('boom')
      })

      test('should reframe AA50 errors from abstractionkit as a paymaster funds error', async () => {
        const akError = new actualAk.AbstractionKitError(
          'SIMULATE_PAYMASTER_VALIDATION',
          'AA50: paymaster deposit too low'
        )
        createPaymasterUserOperationMock.mockRejectedValue(akError)

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)

        await expect(pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' }))
          .rejects.toThrow('Simulation failed: not enough funds in the account to repay the paymaster.')
      })

      test('should throw ConfigurationError when the bundler returns a different paymaster address than configured', async () => {
        const WRONG_PAYMASTER = '0x1111111111111111111111111111111111111111'

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP, paymaster: WRONG_PAYMASTER },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)

        const promise = pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow('paymasterAddress mismatch: configured 0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402 but the paymaster RPC returned 0x1111111111111111111111111111111111111111.')
      })

      test.each([
        ['no paymaster', null, 'The paymaster RPC returned no paymaster for the user operation.'],
        ['another paymaster', '0x1111111111111111111111111111111111111111', 'paymasterAddress mismatch: the paymaster RPC quoted 0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402 for the ERC-20 approval but returned 0x1111111111111111111111111111111111111111.']
      ])('should throw ConfigurationError when the ERC-20 approval was quoted for the configured paymaster but the paymaster RPC returns %s', async (_, finalPaymaster, message) => {
        const approvalError = new actualAk.AbstractionKitError(
          'PAYMASTER_ERROR',
          'token paymaster mismatch',
          { context: { approveSpender: '0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402', finalPaymaster } }
        )
        createPaymasterUserOperationMock.mockRejectedValue(approvalError)

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)

        const promise = pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toMatchObject({ message, cause: approvalError })
      })

      test('should throw in paymaster token mode when the paymaster RPC returns no paymaster', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP, paymaster: null },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)

        const promise = pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow('The paymaster RPC returned no paymaster for the user operation.')
      })

      test('should fetch gas prices via pimlico_getUserOperationGasPrice when the bundler URL is Pimlico', async () => {
        const PIMLICO_BUNDLER = 'https://api.pimlico.io/v2/1/rpc?apikey=test'
        const PIMLICO_CONFIG = {
          ...PAYMASTER_TOKEN_CONFIG,
          bundlerUrl: PIMLICO_BUNDLER
        }

        sendJsonRpcRequestMock.mockImplementation(async (_rpc, method) => {
          if (method === 'eth_chainId') return '0x1'
          if (method === 'pimlico_getUserOperationGasPrice') {
            return { fast: { maxFeePerGas: '0x174876e800', maxPriorityFeePerGas: '0x77359400' } }
          }
          return '0x0'
        })

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PIMLICO_CONFIG)
        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(sendJsonRpcRequestMock).toHaveBeenCalledWith(PIMLICO_BUNDLER, 'pimlico_getUserOperationGasPrice', [])
      })

      test('should not inflate the priority fee when eth_maxPriorityFeePerGas is unsupported by the node', async () => {
        sendJsonRpcRequestMock.mockImplementation(async (_rpc, method) => {
          if (method === 'eth_chainId') return '0x1'
          if (method === 'eth_gasPrice') return '0x174876e800'
          if (method === 'eth_maxPriorityFeePerGas') throw new Error('method not found')
          return '0x0'
        })

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        const createOverrides = createUserOperationMock.mock.calls[0][3]
        expect(createOverrides.maxFeePerGas).toBe(150_000_000_000n)
        expect(createOverrides.maxPriorityFeePerGas).toBe(150_000_000_000n)
      })

      test('should accept a provider as a failover array of URLs and forward the failover provider to abstractionkit', async () => {
        const ARRAY_CONFIG = {
          ...PAYMASTER_TOKEN_CONFIG,
          provider: ['https://primary.url/', 'https://failover.url/']
        }

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, ARRAY_CONFIG)
        await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(createUserOperationMock.mock.calls[0][1]).toBe(pmAccount._eip1193Provider)
      })

      test('should compute the fee via paymaster exchange rate when tokenCost is not provided', async () => {
        const EXCHANGE_RATE = 2_000_000_000_000_000_000n

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: {}
        })

        sendJsonRpcRequestMock.mockImplementation(async (_rpc, method) => {
          if (method === 'eth_chainId') return '0x1'
          if (method === 'eth_gasPrice') return '0x174876e800'
          if (method === 'eth_maxPriorityFeePerGas') return '0x77359400'
          if (method === 'pm_supportedERC20Tokens') {
            return {
              tokens: [{
                address: TOKEN_ADDRESS,
                exchangeRate: '0x' + EXCHANGE_RATE.toString(16)
              }]
            }
          }
          return '0x0'
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        const { fee } = await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(fee).toBe(4_200_000_000_000_000n)
        expect(sendJsonRpcRequestMock).toHaveBeenCalledWith(
          PAYMASTER_TOKEN_CONFIG.bundlerUrl,
          'pm_supportedERC20Tokens',
          [actualAk.ENTRYPOINT_V8]
        )
      })

      test('should fetch exchange rate via pimlico_getTokenQuotes when paymaster URL is Pimlico', async () => {
        const PIMLICO_BUNDLER = 'https://api.pimlico.io/v2/1/rpc?apikey=test'
        const PIMLICO_CONFIG = { ...PAYMASTER_TOKEN_CONFIG, bundlerUrl: PIMLICO_BUNDLER }
        const EXCHANGE_RATE = 2_000_000_000_000_000_000n

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: {}
        })

        sendJsonRpcRequestMock.mockImplementation(async (_rpc, method) => {
          if (method === 'eth_chainId') return '0x1'
          if (method === 'pimlico_getUserOperationGasPrice') {
            return { fast: { maxFeePerGas: '0x174876e800', maxPriorityFeePerGas: '0x77359400' } }
          }
          if (method === 'pimlico_getTokenQuotes') {
            return { quotes: [{ exchangeRate: '0x' + EXCHANGE_RATE.toString(16) }] }
          }
          return '0x0'
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PIMLICO_CONFIG)
        const { fee } = await pmAccount.quoteSendTransaction({ to: SPENDER, value: 1, data: '0x' })

        expect(fee).toBe(4_200_000_000_000_000n)
        expect(sendJsonRpcRequestMock).toHaveBeenCalledWith(
          PIMLICO_BUNDLER,
          'pimlico_getTokenQuotes',
          [{ tokens: [TOKEN_ADDRESS] }, actualAk.ENTRYPOINT_V8, '0x1']
        )
      })
    })

    describe('quoteTransfer', () => {
      test('should return zero fee for sponsored transfers', async () => {
        const TRANSFER = { token: TOKEN_ADDRESS, recipient: SPENDER, amount: 1n }

        const { fee } = await account.quoteTransfer(TRANSFER)

        expect(fee).toBe(0n)
      })

      test('should throw in paymaster token mode when the paymaster RPC returns no paymaster', async () => {
        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP, paymaster: null },
          tokenQuote: { tokenCost: 500_000n }
        })

        const promise = pmAccount.quoteTransfer({ token: TOKEN_ADDRESS, recipient: SPENDER, amount: 100_000n })

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow('The paymaster RPC returned no paymaster for the user operation.')
      })

      test('should return the fee in paymaster token base units for non-sponsored transfers', async () => {
        const DUMMY_TOKEN_COST = 500_000n

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        const { fee } = await pmAccount.quoteTransfer({
          token: TOKEN_ADDRESS,
          recipient: SPENDER,
          amount: 100_000n
        })

        expect(fee).toBe(600_000n)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          PAYMASTER_TOKEN_CONFIG.bundlerUrl,
          { token: TOKEN_ADDRESS },
          { approveAmountPercentageMultiplier: 20 }
        )
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })

      test('should estimate with an unsigned eip-7702 authorization when the account is not delegated yet', async () => {
        getDelegatedAddressMock.mockResolvedValue(null)

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountReadOnlyEvm7702Gasless(ADDRESS, PAYMASTER_TOKEN_CONFIG)
        await pmAccount.quoteTransfer({ token: TOKEN_ADDRESS, recipient: SPENDER, amount: 100_000n })

        const createOverrides = createUserOperationMock.mock.calls[0][3]
        expect(createOverrides.eip7702Auth).toEqual({
          chainId: 1n,
          address: PAYMASTER_TOKEN_CONFIG.delegationAddress
        })
      })
    })

    describe('getTransactionReceipt', () => {
      test('should return the correct transaction receipt', async () => {
        getUserOperationReceiptMock.mockResolvedValue(DUMMY_USER_OP_RECEIPT)
        evmGetTransactionReceiptMock.mockResolvedValue(DUMMY_TX_RECEIPT)

        const receipt = await account.getTransactionReceipt(DUMMY_USER_OP_HASH)

        expect(receipt).toEqual(DUMMY_TX_RECEIPT)
        expect(getUserOperationReceiptMock).toHaveBeenCalledWith(DUMMY_USER_OP_HASH)
        expect(evmGetTransactionReceiptMock).toHaveBeenCalledWith(DUMMY_TX_HASH)
      })

      test('should return null if the bundler has not seen the user operation yet', async () => {
        getUserOperationReceiptMock.mockResolvedValue(null)

        const receipt = await account.getTransactionReceipt(DUMMY_USER_OP_HASH)

        expect(receipt).toBe(null)
      })

      test('should return null if the user operation is known but not yet included in a block', async () => {
        getUserOperationReceiptMock.mockResolvedValue({ ...DUMMY_USER_OP_RECEIPT, receipt: {} })

        const receipt = await account.getTransactionReceipt(DUMMY_USER_OP_HASH)

        expect(receipt).toBe(null)
      })
    })

    describe('getTransaction', () => {
      test('throws ValueError for a malformed user operation hash', async () => {
        await expect(account.getTransaction('0xnotahash')).rejects.toThrow(ValueError)
        expect(getUserOperationByHashMock).not.toHaveBeenCalled()
      })

      test('derives finality from the bundling tx and success/fee from the user operation', async () => {
        getUserOperationByHashMock.mockResolvedValue({ transactionHash: DUMMY_TX_HASH })
        getUserOperationReceiptMock.mockResolvedValue(DUMMY_USER_OP_RECEIPT)
        evmGetTransactionMock.mockResolvedValue({ ...DUMMY_EVM_TX_INFO })

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info.hash).toBe(DUMMY_USER_OP_HASH)
        expect(info.finality).toBe('confirmed')
        expect(info.confirmations).toBe(3)
        expect(info.success).toBe(true)
        expect(info.fee).toBe(DUMMY_USER_OP_RECEIPT.actualGasCost)
        expect(info.receipt).toEqual(DUMMY_TX_RECEIPT)
        expect(info.userOperationReceipt).toEqual(DUMMY_USER_OP_RECEIPT)
        expect(evmGetTransactionMock).toHaveBeenCalledWith(DUMMY_TX_HASH)
      })

      test('reports success false when the user operation reverted inside a successful bundling tx', async () => {
        getUserOperationByHashMock.mockResolvedValue({ transactionHash: DUMMY_TX_HASH })
        getUserOperationReceiptMock.mockResolvedValue({ ...DUMMY_USER_OP_RECEIPT, success: false })
        evmGetTransactionMock.mockResolvedValue({ ...DUMMY_EVM_TX_INFO, success: true })

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info.success).toBe(false)
      })

      const userOperationEventLog = ({ address = actualAk.ENTRYPOINT_V8, userOpHash = DUMMY_USER_OP_HASH, success = false } = {}) => {
        const abi = new Interface(['event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)'])

        return {
          address,
          ...abi.encodeEventLog('UserOperationEvent', [userOpHash, ZeroAddress, ZeroAddress, 0n, success, 42n, 21_000n])
        }
      }

      const mockMissingReceipt = (logs) => {
        getUserOperationByHashMock.mockResolvedValue({ transactionHash: DUMMY_TX_HASH })
        getUserOperationReceiptMock.mockResolvedValue(null)
        evmGetTransactionMock.mockResolvedValue({ ...DUMMY_EVM_TX_INFO, receipt: { ...DUMMY_TX_RECEIPT, logs } })
      }

      test.each([true, false])('takes success (%s) and fee from the UserOperationEvent when the user operation receipt is missing', async (success) => {
        const logs = [userOperationEventLog({ success })]

        mockMissingReceipt(logs)

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info).toEqual({
          hash: DUMMY_USER_OP_HASH,
          finality: 'confirmed',
          success,
          block: DUMMY_EVM_TX_INFO.block,
          fee: 42n,
          confirmations: 3,
          receipt: { ...DUMMY_TX_RECEIPT, logs },
          userOperationReceipt: null
        })
        expect(getUserOperationByHashMock).toHaveBeenCalledWith(DUMMY_USER_OP_HASH)
        expect(getUserOperationReceiptMock).toHaveBeenCalledWith(DUMMY_USER_OP_HASH)
        expect(evmGetTransactionMock).toHaveBeenCalledWith(DUMMY_TX_HASH)
      })

      test('finds the UserOperationEvent when the given hash is upper case', async () => {
        mockMissingReceipt([userOperationEventLog({ success: true })])

        const info = await account.getTransaction('0x' + DUMMY_USER_OP_HASH.slice(2).toUpperCase())

        expect(info.success).toBe(true)
        expect(info.fee).toBe(42n)
      })

      test('finds the UserOperationEvent of an EntryPoint version other than the configured one', async () => {
        mockMissingReceipt([userOperationEventLog({ address: actualAk.ENTRYPOINT_V9, success: true })])

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info.success).toBe(true)
        expect(info.fee).toBe(42n)
      })

      test.each([
        ['there is no UserOperationEvent', []],
        ['the event is for another user operation', [userOperationEventLog({ userOpHash: DUMMY_TX_HASH })]],
        ['the event was not emitted by the EntryPoint', [userOperationEventLog({ address: ZeroAddress })]]
      ])('leaves success and fee unset when the receipt is missing and %s', async (_, logs) => {
        mockMissingReceipt(logs)

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info.finality).toBe('confirmed')
        expect(info.success).toBeUndefined()
        expect(info.fee).toBeUndefined()
      })

      test('ignores the other events of the bundling transaction', async () => {
        const abi = new Interface([
          'event BeforeExecution()',
          'event UserOperationRevertReason(bytes32 indexed userOpHash, address indexed sender, uint256 nonce, bytes revertReason)'
        ])

        mockMissingReceipt([
          { address: actualAk.ENTRYPOINT_V8, ...abi.encodeEventLog('BeforeExecution', []) },
          userOperationEventLog({ userOpHash: DUMMY_TX_HASH, success: true }),
          { address: actualAk.ENTRYPOINT_V8, ...abi.encodeEventLog('UserOperationRevertReason', [DUMMY_USER_OP_HASH, ZeroAddress, 0n, '0x']) },
          userOperationEventLog({ success: false })
        ])

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info.success).toBe(false)
        expect(info.fee).toBe(42n)
      })

      test('leaves success and fee unset while the bundling transaction is pending', async () => {
        getUserOperationByHashMock.mockResolvedValue({ transactionHash: DUMMY_TX_HASH })
        getUserOperationReceiptMock.mockResolvedValue(null)
        evmGetTransactionMock.mockResolvedValue({ hash: DUMMY_TX_HASH, finality: 'pending', confirmations: 0, receipt: null })

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info).toEqual({ hash: DUMMY_USER_OP_HASH, finality: 'pending', confirmations: 0, receipt: null, userOperationReceipt: null })
      })

      test('returns pending when the user operation is known but not yet mined', async () => {
        getUserOperationByHashMock.mockResolvedValue({ transactionHash: null })

        const info = await account.getTransaction(DUMMY_USER_OP_HASH)

        expect(info.finality).toBe('pending')
        expect(info.success).toBeUndefined()
        expect(info.confirmations).toBe(0)
        expect(info.receipt).toBeNull()
        expect(info.userOperationReceipt).toBeNull()
        expect(evmGetTransactionMock).not.toHaveBeenCalled()
      })

      test('throws NoSuchElementError when the bundler has never seen the user operation', async () => {
        getUserOperationByHashMock.mockResolvedValue(null)

        await expect(account.getTransaction(DUMMY_USER_OP_HASH)).rejects.toThrow(NoSuchElementError)
        expect(evmGetTransactionMock).not.toHaveBeenCalled()
      })

      test('throws NoSuchElementError when the bundling tx can no longer be found', async () => {
        getUserOperationByHashMock.mockResolvedValue({ transactionHash: DUMMY_TX_HASH })
        getUserOperationReceiptMock.mockResolvedValue(DUMMY_USER_OP_RECEIPT)
        evmGetTransactionMock.mockRejectedValue(new NoSuchElementError(`No transaction found for '${DUMMY_TX_HASH}'.`))

        await expect(account.getTransaction(DUMMY_USER_OP_HASH)).rejects.toThrow(NoSuchElementError)
      })
    })

    describe('getUserOperationReceipt', () => {
      test('should return the user operation receipt', async () => {
        getUserOperationReceiptMock.mockResolvedValue(DUMMY_USER_OP_RECEIPT)

        const receipt = await account.getUserOperationReceipt(DUMMY_USER_OP_HASH)

        expect(receipt).toEqual(DUMMY_USER_OP_RECEIPT)
        expect(getUserOperationReceiptMock).toHaveBeenCalledWith(DUMMY_USER_OP_HASH)
      })

      test('should return null if the bundler reports no receipt', async () => {
        getUserOperationReceiptMock.mockResolvedValue(null)

        const receipt = await account.getUserOperationReceipt(DUMMY_USER_OP_HASH)

        expect(receipt).toBe(null)
      })

      test('should rethrow unexpected errors', async () => {
        getUserOperationReceiptMock.mockRejectedValue(new Error('Network failure'))

        await expect(account.getUserOperationReceipt(DUMMY_USER_OP_HASH))
          .rejects.toThrow('Network failure')
      })
    })

    describe('verify', () => {
      const MESSAGE = 'Dummy message to sign.'
      const SIGNATURE = '0xd130f94c52bf393206267278ac0b6009e14f11712578e5c1f7afe4a12685c5b96a77a0832692d96fc51f4bd403839572c55042ecbcc92d215879c5c8bb5778c51c'

      test('should return true for a valid signature', async () => {
        verifyMock.mockResolvedValue(true)

        const result = await account.verify(MESSAGE, SIGNATURE)

        expect(result).toBe(true)
        expect(verifyMock).toHaveBeenCalledWith(MESSAGE, SIGNATURE)
      })

      test('should return false for an invalid signature', async () => {
        verifyMock.mockResolvedValue(false)

        const result = await account.verify('wrong message', SIGNATURE)

        expect(result).toBe(false)
        expect(verifyMock).toHaveBeenCalledWith('wrong message', SIGNATURE)
      })

      test('should throw on a malformed signature', async () => {
        verifyMock.mockRejectedValue(new Error('invalid BytesLike value'))

        await expect(account.verify(MESSAGE, '0xinvalid'))
          .rejects.toThrow('invalid BytesLike value')

        expect(verifyMock).toHaveBeenCalledWith(MESSAGE, '0xinvalid')
      })
    })

    describe('verifyTypedData', () => {
      const TYPED_DATA = {
        domain: {
          name: 'TestApp',
          version: '1',
          chainId: 1,
          verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC'
        },
        types: {
          Person: [
            { name: 'name', type: 'string' },
            { name: 'wallet', type: 'address' }
          ]
        },
        message: {
          name: 'Alice',
          wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826'
        }
      }

      const TYPED_DATA_SIGNATURE = '0x1b319d2006b194b044eaff941404d39b8532de6c9a689dfa6cb03ca56fade1451ff857ea3c473cc66853e2f287a2c0ed4b7cc26de17e8b9145972c750514ac101c'

      test('should return true for a valid typed data signature', async () => {
        verifyTypedDataMock.mockResolvedValue(true)

        const result = await account.verifyTypedData(TYPED_DATA, TYPED_DATA_SIGNATURE)

        expect(result).toBe(true)
        expect(verifyTypedDataMock).toHaveBeenCalledWith(TYPED_DATA, TYPED_DATA_SIGNATURE)
      })

      test('should return false for an invalid typed data signature', async () => {
        verifyTypedDataMock.mockResolvedValue(false)

        const result = await account.verifyTypedData(TYPED_DATA, TYPED_DATA_SIGNATURE)

        expect(result).toBe(false)
        expect(verifyTypedDataMock).toHaveBeenCalledWith(TYPED_DATA, TYPED_DATA_SIGNATURE)
      })
    })
  })
})
