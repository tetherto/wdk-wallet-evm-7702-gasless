import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import * as bip39 from 'bip39'
import { Contract, keccak256, toUtf8Bytes, verifyAuthorization } from 'ethers'

import { AssertionError, DisposalError, ValueError } from '@tetherto/wdk-wallet'

import { ConfigurationError } from '../src/errors.js'

const actualWalletEvm = await import('@tetherto/wdk-wallet-evm')
const actualAk = await import('abstractionkit')
const { PrivateKeySignerEvm, SeedSignerEvm } = await import('@tetherto/wdk-wallet-evm/signers')

const getAllowanceMock = jest.fn()
const getNetworkMock = jest.fn()

const WalletAccountReadOnlyEvmMock = jest.fn().mockImplementation(() => ({
  getAllowance: getAllowanceMock,
  _provider: { getNetwork: getNetworkMock }
}))

Object.defineProperties(WalletAccountReadOnlyEvmMock, Object.getOwnPropertyDescriptors(actualWalletEvm.WalletAccountReadOnlyEvm))

jest.unstable_mockModule('@tetherto/wdk-wallet-evm', () => ({
  ...actualWalletEvm,
  WalletAccountReadOnlyEvm: WalletAccountReadOnlyEvmMock
}))

const createUserOperationMock = jest.fn()
const createPaymasterUserOperationMock = jest.fn()
const sendUserOperationMock = jest.fn()
const getUserOperationReceiptMock = jest.fn()
const sendJsonRpcRequestMock = jest.fn()
const fetchAccountNonceMock = jest.fn()

const V08_DELEGATION_ADDRESS = actualAk.Simple7702Account.DEFAULT_DELEGATEE_ADDRESS
const V09_DELEGATION_ADDRESS = actualAk.Simple7702AccountV09.DEFAULT_DELEGATEE_ADDRESS

const Simple7702AccountMock = jest.fn().mockImplementation(() => ({
  createUserOperation: createUserOperationMock
}))
Simple7702AccountMock.getUserOperationEip712Data = actualAk.Simple7702Account.getUserOperationEip712Data
Simple7702AccountMock.DEFAULT_DELEGATEE_ADDRESS = V08_DELEGATION_ADDRESS

const Simple7702AccountV09Mock = jest.fn().mockImplementation(() => ({
  createUserOperation: createUserOperationMock
}))
Simple7702AccountV09Mock.getUserOperationEip712Data = actualAk.Simple7702AccountV09.getUserOperationEip712Data
Simple7702AccountV09Mock.DEFAULT_DELEGATEE_ADDRESS = V09_DELEGATION_ADDRESS

const BundlerMock = jest.fn().mockImplementation(() => ({
  sendUserOperation: sendUserOperationMock,
  getUserOperationReceipt: getUserOperationReceiptMock
}))

const Erc7677PaymasterMock = jest.fn().mockImplementation(() => ({
  createPaymasterUserOperation: createPaymasterUserOperationMock
}))

jest.unstable_mockModule('abstractionkit', () => ({
  ...actualAk,
  Simple7702Account: Simple7702AccountMock,
  Simple7702AccountV09: Simple7702AccountV09Mock,
  Bundler: BundlerMock,
  Erc7677Paymaster: Erc7677PaymasterMock,
  sendJsonRpcRequest: sendJsonRpcRequestMock,
  fetchAccountNonce: fetchAccountNonceMock
}))

const { WalletAccountEvm7702Gasless, WalletAccountReadOnlyEvm7702Gasless } = await import('../index.js')

const SEED_PHRASE = 'cook voyage document eight skate token alien guide drink uncle term abuse'
const INVALID_SEED_PHRASE = 'invalid seed phrase'
const SEED = bip39.mnemonicToSeedSync(SEED_PHRASE)

const ACCOUNT = {
  index: 0,
  path: "m/44'/60'/0'/0/0",
  address: '0x405005C7c4422390F4B334F64Cf20E0b767131d0',
  keyPair: {
    privateKey: '260905feebf1ec684f36f1599128b85f3a26c2b817f2065a2fc278398449c41f',
    publicKey: '036c082582225926b9356d95b91a4acffa3511b7cc2a14ef5338c090ea2cc3d0aa'
  }
}

const USDT_MAINNET_ADDRESS = '0xdAC17F958D2ee523a2206206994597C13D831ec7'

const DUMMY_USER_OP_HASH = '0xabc123def456abc123def456abc123def456abc123def456abc123def456abc1'

const DUMMY_SPONSORED_OP = {
  sender: ACCOUNT.address,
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

// The authorization abstractionkit puts on the user operation when it is given an unsigned one.
const PLACEHOLDER_AUTH = {
  chainId: '0x01',
  address: '0xe6Cae83BdE06E4c305530e199D7217f42808555B',
  nonce: '0x00',
  yParity: '0x0',
  r: '0x4277ba564d2c138823415df0ec8e8f97f30825056d54ec5128a8b29ec2dd81b2',
  s: '0x1075a1bec7f59848cca899ece93075199cd2aabceb0654b9ae00b881a30044cd'
}

const DUMMY_UNDELEGATED_OP = { ...DUMMY_SPONSORED_OP, factory: '0x7702', eip7702Auth: PLACEHOLDER_AUTH }

const EIP1193_PROVIDER = {
  request: jest.fn(async ({ method }) => {
    if (method === 'eth_chainId') return '0x1'
    if (method === 'eth_getCode') return '0x'
    if (method === 'eth_getTransactionCount') return '0x0'
    if (method === 'net_version') return '1'
    return null
  })
}

const SPONSORED_CONFIG = {
  provider: EIP1193_PROVIDER,
  delegationAddress: '0xe6Cae83BdE06E4c305530e199D7217f42808555B',
  bundlerUrl: 'https://dummy-bundler.url/',
  isSponsored: true
}

const OTHER_PAYMASTER_TOKEN_ADDRESS = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

const PAYMASTER_TOKEN_CONFIG = {
  ...SPONSORED_CONFIG,
  isSponsored: false,
  paymasterAddress: '0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402',
  paymasterToken: { address: USDT_MAINNET_ADDRESS }
}

const DELEGATED_CODE = '0xef0100' + SPONSORED_CONFIG.delegationAddress.slice(2).toLowerCase()
const DELEGATED_PROVIDER = {
  request: async ({ method }) => {
    if (method === 'eth_chainId') return '0x1'
    if (method === 'eth_getCode') return DELEGATED_CODE
    if (method === 'eth_getTransactionCount') return '0x0'
    if (method === 'net_version') return '1'
    return null
  }
}

describe('@tetherto/wdk-wallet-evm-7702-gasless', () => {
  describe('WalletAccountEvm7702Gasless', () => {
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
      sendUserOperationMock.mockResolvedValue(DUMMY_USER_OP_HASH)
      fetchAccountNonceMock.mockResolvedValue(0n)
  
      account = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)
    })
  
    afterEach(() => {
      account.dispose()
    })

    describe('entryPointVersion', () => {
      const TX = { to: ACCOUNT.address, value: 1, data: '0x' }

      const V09_CONFIG = {
        ...SPONSORED_CONFIG,
        entryPointVersion: '0.9',
        delegationAddress: V09_DELEGATION_ADDRESS
      }

      const EXPECTED_V08_USER_OP_SIGNATURE = '0x0a0e80ba705b1cae8f6414c3b912e4709e5bcb6cfbf3decb68c775fc82f7068903c0f397aca98fbd946d95c34ff92f858c5263eb6f5796089898e6a9e23c100e1c'
      const EXPECTED_V09_USER_OP_SIGNATURE = '0x091189c6565eeb09ec89554a41c7912e8d68e0ec8a730636289218dcfda2ba7e723a24794fa5a99a3ccbbd6f95bce972f21fbcff98b68d04f9128733d1fd44241c'

      let v09Account

      beforeEach(() => {
        v09Account = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", V09_CONFIG)
      })

      afterEach(() => {
        v09Account.dispose()
      })

      test('should submit the user operation to the v0.9 EntryPoint', async () => {
        await v09Account.sendTransaction(TX)

        expect(sendUserOperationMock).toHaveBeenCalledWith(
          { ...DUMMY_SPONSORED_OP, signature: EXPECTED_V09_USER_OP_SIGNATURE },
          actualAk.ENTRYPOINT_V9
        )
      })

      test('should sign the user operation over the v0.9 EntryPoint domain', async () => {
        const signedOp = await v09Account.signTransaction(TX)

        expect(signedOp.signature).toBe(EXPECTED_V09_USER_OP_SIGNATURE)
        expect(signedOp.signature).not.toBe(EXPECTED_V08_USER_OP_SIGNATURE)
      })

      test('should read the nonce lane from the v0.9 EntryPoint', async () => {
        fetchAccountNonceMock.mockResolvedValue(3n)

        await v09Account.sendTransaction(TX, { nonceKey: 7 })

        expect(fetchAccountNonceMock).toHaveBeenCalledWith(
          expect.anything(),
          actualAk.ENTRYPOINT_V9,
          ACCOUNT.address,
          7n
        )
      })

      test('should submit the user operation to the v0.8 EntryPoint when no version is configured', async () => {
        await account.sendTransaction(TX)

        expect(sendUserOperationMock).toHaveBeenCalledWith(
          { ...DUMMY_SPONSORED_OP, signature: EXPECTED_V08_USER_OP_SIGNATURE },
          actualAk.ENTRYPOINT_V8
        )
      })
    })

    describe('nonce lanes', () => {
      const TX = { to: ACCOUNT.address, value: 1, data: '0x' }
      const MAX_UINT192 = (1n << 192n) - 1n
      const MAX_UINT64 = (1n << 64n) - 1n

      test('should not set a nonce override on a normal send (default key-0 path)', async () => {
        await account.sendTransaction(TX)

        expect(createUserOperationMock.mock.calls[0][3].nonce).toBeUndefined()
        expect(fetchAccountNonceMock).not.toHaveBeenCalled()
      })

      test('should place a parallel send in a fresh lane (non-zero key, sequence 0) without an on-chain nonce read', async () => {
        await account.sendTransaction(TX, { parallel: true })

        const nonce = createUserOperationMock.mock.calls[0][3].nonce
        expect(nonce >> 64n).not.toBe(0n)
        expect(nonce & MAX_UINT64).toBe(0n)
        expect(fetchAccountNonceMock).not.toHaveBeenCalled()
      })

      test('should give each parallel send its own distinct lane', async () => {
        await Promise.all([account.sendTransaction(TX, { parallel: true }), account.sendTransaction(TX, { parallel: true })])

        const keyA = createUserOperationMock.mock.calls[0][3].nonce >> 64n
        const keyB = createUserOperationMock.mock.calls[1][3].nonce >> 64n
        expect(keyA).not.toBe(keyB)
      })

      test('should use a raw bigint nonceKey verbatim, at its current sequence', async () => {
        const KEY = 42n
        const FULL_NONCE = (KEY << 64n) | 3n
        fetchAccountNonceMock.mockResolvedValue(FULL_NONCE)
        const address = await account.getAddress()

        await account.sendTransaction(TX, { nonceKey: KEY })

        expect(fetchAccountNonceMock).toHaveBeenCalledWith(expect.anything(), actualAk.ENTRYPOINT_V8, address, KEY)
        expect(createUserOperationMock.mock.calls[0][3].nonce).toBe(FULL_NONCE)
      })

      test('should accept a number nonceKey as a small raw key', async () => {
        const address = await account.getAddress()

        await account.sendTransaction(TX, { nonceKey: 7 })

        expect(fetchAccountNonceMock).toHaveBeenCalledWith(expect.anything(), actualAk.ENTRYPOINT_V8, address, 7n)
      })

      test('should derive a deterministic lane key from a string nonceKey', async () => {
        const LABEL = 'payments'
        const EXPECTED_KEY = BigInt(keccak256(toUtf8Bytes(LABEL))) & MAX_UINT192
        const address = await account.getAddress()

        await account.sendTransaction(TX, { nonceKey: LABEL })

        expect(fetchAccountNonceMock).toHaveBeenCalledWith(expect.anything(), actualAk.ENTRYPOINT_V8, address, EXPECTED_KEY)
      })

      test('should reject a bigint nonceKey above the uint192 range', async () => {
        await expect(account.sendTransaction(TX, { nonceKey: MAX_UINT192 + 1n }))
          .rejects.toThrow('nonceKey must be within the uint192 range (0 to 2^192 - 1).')
        expect(fetchAccountNonceMock).not.toHaveBeenCalled()
      })

      test('should reject a negative bigint nonceKey', async () => {
        await expect(account.sendTransaction(TX, { nonceKey: -1n }))
          .rejects.toThrow('nonceKey must be within the uint192 range (0 to 2^192 - 1).')
      })
    })

    describe('constructor', () => {
      test('should successfully initialize an account for the given seed phrase and path', () => {
        expect(account.path).toBe(ACCOUNT.path)
        expect(account.keyPair).toEqual({
          privateKey: new Uint8Array(Buffer.from(ACCOUNT.keyPair.privateKey, 'hex')),
          publicKey: new Uint8Array(Buffer.from(ACCOUNT.keyPair.publicKey, 'hex'))
        })
      })
  
      test('should successfully initialize an account for the given seed and path', () => {
        const acc = new WalletAccountEvm7702Gasless(SEED, "0'/0/0", SPONSORED_CONFIG)
  
        expect(acc.path).toBe(ACCOUNT.path)
        expect(acc.keyPair).toEqual({
          privateKey: new Uint8Array(Buffer.from(ACCOUNT.keyPair.privateKey, 'hex')),
          publicKey: new Uint8Array(Buffer.from(ACCOUNT.keyPair.publicKey, 'hex'))
        })
      })
  
      test('should successfully initialize an account from an existing WalletAccountEvm', () => {
        const ownerAccount = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)
        const acc = new WalletAccountEvm7702Gasless(ownerAccount, SPONSORED_CONFIG)
  
        expect(acc.path).toBe(ACCOUNT.path)
        expect(acc.keyPair).toEqual({
          privateKey: new Uint8Array(Buffer.from(ACCOUNT.keyPair.privateKey, 'hex')),
          publicKey: new Uint8Array(Buffer.from(ACCOUNT.keyPair.publicKey, 'hex'))
        })
      })
  
      test('should throw if the seed phrase is invalid', () => {
        expect(() => { new WalletAccountEvm7702Gasless(INVALID_SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG) })
          .toThrow('The seed phrase is invalid.')
      })
  
      test('should throw if the path is invalid', () => {
        expect(() => { new WalletAccountEvm7702Gasless(SEED_PHRASE, "a'/b/c", SPONSORED_CONFIG) })
          .toThrow('invalid path component')
      })
  
      test('should throw if provider is missing from the config', () => {
        expect(() => new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...SPONSORED_CONFIG, provider: undefined }))
          .toThrow('Missing required configuration field: provider.')
      })
  
      test('should throw if bundlerUrl is missing from the config', () => {
        expect(() => new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...SPONSORED_CONFIG, bundlerUrl: undefined }))
          .toThrow('Missing required configuration field: bundlerUrl.')
      })
  
      test('should throw if delegationAddress is missing from the config', () => {
        expect(() => new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...SPONSORED_CONFIG, delegationAddress: undefined }))
          .toThrow('Missing required configuration field: delegationAddress.')
      })
    })

    describe('constructor with a seed and no path', () => {
      test('should default to the first account', async () => {
        const acc = new WalletAccountEvm7702Gasless(SEED_PHRASE, SPONSORED_CONFIG)

        expect(acc.path).toBe(ACCOUNT.path)
        expect(await acc.getAddress()).toBe(ACCOUNT.address)

        acc.dispose()
      })
    })

    describe('constructor with a signer', () => {
      let signer

      beforeEach(async () => {
        signer = await new SeedSignerEvm(SEED_PHRASE, "m/44'/60'").derive("0'/0/0")
      })

      afterEach(() => {
        signer.dispose()
      })

      test('should derive the same address as the equivalent seed account', async () => {
        const acc = new WalletAccountEvm7702Gasless(signer, SPONSORED_CONFIG)

        expect(await acc.getAddress()).toBe(ACCOUNT.address)
        expect(acc.path).toBe(ACCOUNT.path)
        expect(acc.keyPair).toEqual(signer.keyPair)
      })

      test('should sign messages through the signer', async () => {
        const acc = new WalletAccountEvm7702Gasless(signer, SPONSORED_CONFIG)

        expect(await acc.sign('Dummy message to sign.')).toBe(await account.sign('Dummy message to sign.'))
      })

      test('should not wipe the signer on disposal by default', () => {
        const acc = new WalletAccountEvm7702Gasless(signer, SPONSORED_CONFIG)

        acc.dispose()

        expect(signer.keyPair.privateKey).not.toBeNull()
      })

      test('should wipe the signer on disposal if shouldWipeSignerOnDisposal is set', () => {
        const acc = new WalletAccountEvm7702Gasless(signer, { ...SPONSORED_CONFIG, shouldWipeSignerOnDisposal: true })

        acc.dispose()

        expect(signer.keyPair.privateKey).toBeNull()
      })

      test('should resolve the address from getAddress() when the signer has no sync address', async () => {
        class AsyncAddressSigner extends SeedSignerEvm {
          get address () { return undefined }

          async getAddress () { return ACCOUNT.address }
        }

        const asyncSigner = new AsyncAddressSigner(SEED_PHRASE, ACCOUNT.path)
        const acc = new WalletAccountEvm7702Gasless(asyncSigner, SPONSORED_CONFIG)
        const readOnlyAccount = await acc.toReadOnlyAccount()

        expect(await acc.getAddress()).toBe(ACCOUNT.address)
        expect(await readOnlyAccount.getAddress()).toBe(ACCOUNT.address)

        asyncSigner.dispose()
      })
    })

    describe('constructor with a WalletAccountEvm', () => {
      test('should not dispose the given account on disposal', () => {
        const ownerAccount = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)

        new WalletAccountEvm7702Gasless(ownerAccount, SPONSORED_CONFIG).dispose()

        expect(ownerAccount.keyPair.privateKey).not.toBeNull()

        ownerAccount.dispose()
      })
    })

    describe('constructor ownership of the seed signer', () => {
      test('should wipe the seed signer if the construction fails', () => {
        const disposeSpy = jest.spyOn(SeedSignerEvm.prototype, 'dispose')

        expect(() => new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...SPONSORED_CONFIG, bundlerUrl: undefined }))
          .toThrow(ConfigurationError)

        expect(disposeSpy).toHaveBeenCalledTimes(1)

        disposeSpy.mockRestore()
      })

      test.each([
        ['no path and no configuration', [SEED_PHRASE]],
        ['a path and no configuration', [SEED_PHRASE, "0'/0/0"]]
      ])('should wipe the seed signer if the account is created with %s', (_, args) => {
        const disposeSpy = jest.spyOn(SeedSignerEvm.prototype, 'dispose')

        expect(() => new WalletAccountEvm7702Gasless(...args)).toThrow(TypeError)

        expect(disposeSpy).toHaveBeenCalledTimes(1)

        disposeSpy.mockRestore()
      })

      test('should wipe the seed signer on disposal', () => {
        const acc = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)

        acc.dispose()

        expect(acc.keyPair.privateKey).toBeNull()
      })
    })

    describe('fromPrivateKey', () => {
      let privateKeyAccount

      beforeEach(() => {
        privateKeyAccount = WalletAccountEvm7702Gasless.fromPrivateKey(ACCOUNT.keyPair.privateKey, SPONSORED_CONFIG)
      })

      afterEach(() => {
        privateKeyAccount.dispose()
      })

      test('should create an account owned by the private key', async () => {
        expect(privateKeyAccount).toBeInstanceOf(WalletAccountEvm7702Gasless)
        expect(await privateKeyAccount.getAddress()).toBe(ACCOUNT.address)
        expect(privateKeyAccount.path).toBeNull()
        expect(Buffer.from(privateKeyAccount.keyPair.privateKey).toString('hex')).toBe(ACCOUNT.keyPair.privateKey)
        expect(Buffer.from(privateKeyAccount.keyPair.publicKey).toString('hex')).toBe(ACCOUNT.keyPair.publicKey)
      })

      test('should sign like the equivalent seed account', async () => {
        expect(await privateKeyAccount.sign('Dummy message to sign.')).toBe(await account.sign('Dummy message to sign.'))
      })

      test('should wipe the private key on disposal', () => {
        privateKeyAccount.dispose()

        expect(privateKeyAccount.keyPair.privateKey).toBeNull()
      })

      test('should wipe the private key if the construction fails', () => {
        const disposeSpy = jest.spyOn(PrivateKeySignerEvm.prototype, 'dispose')

        expect(() => WalletAccountEvm7702Gasless.fromPrivateKey(ACCOUNT.keyPair.privateKey, { ...SPONSORED_CONFIG, bundlerUrl: undefined }))
          .toThrow(ConfigurationError)

        expect(disposeSpy).toHaveBeenCalledTimes(1)

        disposeSpy.mockRestore()
      })
    })
  
    describe('EIP-1193 provider support', () => {
      test('should forward an EIP-1193 provider object verbatim to abstractionkit', async () => {
        const TX = { to: ACCOUNT.address, value: 1, data: '0x' }
  
        await account.sendTransaction(TX)
  
        expect(createUserOperationMock.mock.calls[0][1]).toBe(EIP1193_PROVIDER)
      })
    })
  
    describe('sign', () => {
      const MESSAGE = 'Dummy message to sign.'
      const EXPECTED_SIGNATURE = '0xd130f94c52bf393206267278ac0b6009e14f11712578e5c1f7afe4a12685c5b96a77a0832692d96fc51f4bd403839572c55042ecbcc92d215879c5c8bb5778c51c'
  
      test('should return the correct signature', async () => {
        const signature = await account.sign(MESSAGE)
  
        expect(signature).toBe(EXPECTED_SIGNATURE)
      })
    })
  
    describe('signTypedData', () => {
      const TYPED_DATA_DOMAIN = {
        name: 'TestApp',
        version: '1',
        chainId: 1,
        verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC'
      }
  
      const TYPED_DATA_TYPES = {
        Person: [
          { name: 'name', type: 'string' },
          { name: 'wallet', type: 'address' }
        ]
      }
  
      const TYPED_DATA_MESSAGE = {
        name: 'Alice',
        wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826'
      }
  
      const EXPECTED_TYPED_DATA_SIGNATURE = '0x1b319d2006b194b044eaff941404d39b8532de6c9a689dfa6cb03ca56fade1451ff857ea3c473cc66853e2f287a2c0ed4b7cc26de17e8b9145972c750514ac101c'
  
      test('should return the correct signature', async () => {
        const signature = await account.signTypedData({
          domain: TYPED_DATA_DOMAIN,
          types: TYPED_DATA_TYPES,
          message: TYPED_DATA_MESSAGE
        })
  
        expect(signature).toBe(EXPECTED_TYPED_DATA_SIGNATURE)
      })

      test.each([
        ['0.8', actualAk.Simple7702Account, actualAk.ENTRYPOINT_V8],
        ['0.9', actualAk.Simple7702AccountV09, actualAk.ENTRYPOINT_V9]
      ])('should throw if the typed data is a user operation for EntryPoint v%s', async (_, Account, entrypointAddress) => {
        const typedData = Account.getUserOperationEip712Data(DUMMY_SPONSORED_OP, 1n, { entrypointAddress })

        await expect(account.signTypedData(typedData)).rejects.toThrow(ValueError)
      })

      test('should throw if the types contain a user operation, whatever the verifying contract', async () => {
        const { types, message } = actualAk.Simple7702Account.getUserOperationEip712Data(DUMMY_SPONSORED_OP, 1n)

        await expect(account.signTypedData({ domain: TYPED_DATA_DOMAIN, types, message })).rejects.toThrow(ValueError)
      })

      test('should throw if the verifying contract is a lowercase EntryPoint address', async () => {
        await expect(account.signTypedData({
          domain: { ...TYPED_DATA_DOMAIN, verifyingContract: actualAk.ENTRYPOINT_V8.toLowerCase() },
          types: TYPED_DATA_TYPES,
          message: TYPED_DATA_MESSAGE
        })).rejects.toThrow(ValueError)
      })

      test('should sign typed data without a verifying contract', async () => {
        const { verifyingContract, ...domain } = TYPED_DATA_DOMAIN

        const signature = await account.signTypedData({ domain, types: TYPED_DATA_TYPES, message: TYPED_DATA_MESSAGE })

        expect(signature).toMatch(/^0x[0-9a-f]{130}$/)
      })
    })
  
    describe('signTransaction', () => {
      const EXPECTED_USER_OP_SIGNATURE = '0x0a0e80ba705b1cae8f6414c3b912e4709e5bcb6cfbf3decb68c775fc82f7068903c0f397aca98fbd946d95c34ff92f858c5263eb6f5796089898e6a9e23c100e1c'

      test('should return a signed user operation without broadcasting', async () => {
        const TRANSACTION = { to: ACCOUNT.address, value: 1, data: '0x' }

        const signedOp = await account.signTransaction(TRANSACTION)

        expect(signedOp).toEqual({ ...DUMMY_SPONSORED_OP, signature: EXPECTED_USER_OP_SIGNATURE })
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should throw if the fee exceeds the transaction max fee configuration', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 0n
        })

        await expect(pmAccount.signTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }))
          .rejects.toThrow('Exceeded maximum fee cost for transaction operation.')

        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })

      test('should keep the account transaction max fee when the call sets it to undefined', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 0n
        })

        await expect(pmAccount.signTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }, { transactionMaxFee: undefined }))
          .rejects.toThrow('Exceeded maximum fee cost for transaction operation.')

        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should throw if the call switches the paymaster token without its own transaction max fee', async () => {
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 600_000n
        })

        await expect(pmAccount.signTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }, { paymasterToken: { address: OTHER_PAYMASTER_TOKEN_ADDRESS } }))
          .rejects.toThrow(new ValueError("The call options change the payment mode or paymaster token, so they must also set 'transactionMaxFee' in the new unit."))

        expect(createPaymasterUserOperationMock).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should approve the paymaster the fee with its 20% tolerance when no max fee is configured', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", PAYMASTER_TOKEN_CONFIG)

        await pmAccount.signTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })

        expect(createPaymasterUserOperationMock).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          PAYMASTER_TOKEN_CONFIG.bundlerUrl,
          { token: USDT_MAINNET_ADDRESS },
          { approveAmountPercentageMultiplier: 20 }
        )
      })

      test('should estimate a capped fee for an undeployed EOA with an unsigned EIP-7702 authorization and return the signed one', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_UNDELEGATED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const ownerAccount = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", { provider: EIP1193_PROVIDER })
        const wdkAuth = await ownerAccount.signAuthorization({ address: SPONSORED_CONFIG.delegationAddress })
        const expectedAuth = {
          chainId: '0x01',
          address: wdkAuth.address,
          nonce: '0x00',
          yParity: Number(wdkAuth.signature.yParity) === 0 ? '0x0' : '0x1',
          r: wdkAuth.signature.r,
          s: wdkAuth.signature.s
        }
        ownerAccount.dispose()

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 1_000_000n
        })

        const signedOp = await pmAccount.signTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })

        expect(signedOp).toEqual({
          ...DUMMY_UNDELEGATED_OP,
          eip7702Auth: expectedAuth,
          signature: '0x64b2250e6a0ee8990875ab3301205da797491843670b0c3a68bcdb99ae1948e74a7fb3a768084c5a9671b1aa4cd750b423770673bc6351328f203fb057423ebf1b'
        })
        expect(createUserOperationMock).toHaveBeenCalledTimes(1)
        expect(createUserOperationMock.mock.calls[0][3].eip7702Auth).toEqual({
          chainId: 1n,
          address: SPONSORED_CONFIG.delegationAddress
        })
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })

      test('should reuse a prior quote when signing for an already-delegated EOA and clear the cache', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })
        fetchAccountNonceMock.mockResolvedValue(0n)
        sendUserOperationMock.mockResolvedValue(DUMMY_USER_OP_HASH)

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          provider: DELEGATED_PROVIDER,
          transactionMaxFee: 1_000_000n
        })

        const TRANSACTION = { to: ACCOUNT.address, value: 1, data: '0x' }

        await pmAccount.quoteSendTransaction(TRANSACTION)
        await pmAccount.signTransaction(TRANSACTION)

        expect(createUserOperationMock).toHaveBeenCalledTimes(1)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)

        await pmAccount.sendTransaction(TRANSACTION)

        expect(createUserOperationMock).toHaveBeenCalledTimes(2)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(2)
      })

      test('should not reuse a token-paymaster quote when signing with isSponsored override', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })
        fetchAccountNonceMock.mockResolvedValue(0n)

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          provider: DELEGATED_PROVIDER
        })

        const TRANSACTION = { to: ACCOUNT.address, value: 1, data: '0x' }

        await pmAccount.quoteSendTransaction(TRANSACTION)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
        expect(createPaymasterUserOperationMock.mock.calls[0][3]).toEqual({ token: USDT_MAINNET_ADDRESS })

        const { fee: sponsoredQuote } = await pmAccount.quoteSendTransaction(TRANSACTION, { isSponsored: true })
        expect(sponsoredQuote).toBe(0n)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)

        createPaymasterUserOperationMock.mockResolvedValue({ userOperation: { ...DUMMY_SPONSORED_OP } })

        await pmAccount.signTransaction(TRANSACTION, { isSponsored: true })

        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(2)
        expect(createPaymasterUserOperationMock.mock.calls[1][3]).toEqual({})
      })

      test('should not reuse a quote when signing with a different paymaster token', async () => {
        const USDC_MAINNET_ADDRESS = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })
        fetchAccountNonceMock.mockResolvedValue(0n)

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          provider: DELEGATED_PROVIDER
        })

        const TRANSACTION = { to: ACCOUNT.address, value: 1, data: '0x' }

        await pmAccount.quoteSendTransaction(TRANSACTION)
        expect(createPaymasterUserOperationMock.mock.calls[0][3]).toEqual({ token: USDT_MAINNET_ADDRESS })

        await pmAccount.signTransaction(TRANSACTION, {
          paymasterToken: { address: USDC_MAINNET_ADDRESS }
        })

        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(2)
        expect(createPaymasterUserOperationMock.mock.calls[1][3]).toEqual({ token: USDC_MAINNET_ADDRESS })
      })
    })

    describe('signed user operations', () => {
      const SIGNED_OP = { ...DUMMY_SPONSORED_OP, signature: '0xdeadbeef' }
      const SIGNED_OP_WITHOUT_PAYMASTER = {
        ...SIGNED_OP,
        paymaster: null,
        paymasterVerificationGasLimit: null,
        paymasterPostOpGasLimit: null
      }

      test('quoteSendTransaction should quote an already-signed user operation without broadcasting (sponsored)', async () => {
        const { fee } = await account.quoteSendTransaction(SIGNED_OP)

        expect(fee).toBe(0n)
        expect(sendUserOperationMock).not.toHaveBeenCalled()
        expect(createUserOperationMock).not.toHaveBeenCalled()
      })

      test('quoteSendTransaction should quote a signed user operation without a paymaster from its gas fields (sponsored)', async () => {
        const { fee } = await account.quoteSendTransaction(SIGNED_OP_WITHOUT_PAYMASTER)

        expect(fee).toBe(1_800_000_000_000_000n)
        expect(createPaymasterUserOperationMock).not.toHaveBeenCalled()
      })

      test('quoteSendTransaction should quote an already-signed user operation from its gas fields (token paymaster)', async () => {
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", PAYMASTER_TOKEN_CONFIG)

        const { fee } = await pmAccount.quoteSendTransaction(SIGNED_OP)

        expect(fee).toBe(BigInt(actualAk.calculateUserOperationMaxGasCost(SIGNED_OP)))
        expect(createPaymasterUserOperationMock).not.toHaveBeenCalled()
      })

      test('sendTransaction should broadcast an already-signed user operation directly', async () => {
        const { hash, fee } = await account.sendTransaction(SIGNED_OP)

        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(0n)
        expect(sendUserOperationMock).toHaveBeenCalledWith(SIGNED_OP, actualAk.ENTRYPOINT_V8)
        expect(createUserOperationMock).not.toHaveBeenCalled()
      })

      test('sendTransaction should report the gas cost of a signed user operation without a paymaster (sponsored)', async () => {
        const { hash, fee } = await account.sendTransaction(SIGNED_OP_WITHOUT_PAYMASTER)

        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(1_800_000_000_000_000n)
        expect(sendUserOperationMock).toHaveBeenCalledWith(SIGNED_OP_WITHOUT_PAYMASTER, actualAk.ENTRYPOINT_V8)
      })

      test('sendTransaction should broadcast an already-signed user operation even when transactionMaxFee is set', async () => {
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 0n
        })

        const { hash, fee } = await pmAccount.sendTransaction(SIGNED_OP)

        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(BigInt(actualAk.calculateUserOperationMaxGasCost(SIGNED_OP)))
        expect(sendUserOperationMock).toHaveBeenCalledWith(SIGNED_OP, actualAk.ENTRYPOINT_V8)
        expect(createUserOperationMock).not.toHaveBeenCalled()
        expect(createPaymasterUserOperationMock).not.toHaveBeenCalled()
      })

      test('should assert the provider chain before broadcasting an already-signed user operation', async () => {
        const mismatched = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...SPONSORED_CONFIG, chainId: 137 })

        await expect(mismatched.sendTransaction(SIGNED_OP))
          .rejects.toThrow(new ConfigurationError('Provider is on chain 1 but the wallet is configured for chain 137'))

        expect(sendUserOperationMock).not.toHaveBeenCalled()
        mismatched.dispose()
      })
    })

    describe.each([
      ['no paymaster in sponsored mode', SPONSORED_CONFIG, null, 'The paymaster RPC returned no paymaster for the user operation.'],
      ['no paymaster in paymaster token mode', PAYMASTER_TOKEN_CONFIG, null, 'The paymaster RPC returned no paymaster for the user operation.'],
      ['another paymaster in paymaster token mode', PAYMASTER_TOKEN_CONFIG, '0x1111111111111111111111111111111111111111', 'paymasterAddress mismatch: configured 0x888888888888Ec68A58AB8094Cc1AD20Ba3D2402 but the paymaster RPC returned 0x1111111111111111111111111111111111111111.']
    ])('when the paymaster RPC returns %s', (_, config, paymaster, message) => {
      const TRANSACTION = { to: ACCOUNT.address, value: 1, data: '0x' }
      const RECIPIENT = '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd'

      let ownerAccount
      let signTypedDataSpy

      beforeEach(() => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP, paymaster }
        })

        const owner = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", { provider: EIP1193_PROVIDER })
        signTypedDataSpy = jest.spyOn(owner, 'signTypedData')
        ownerAccount = new WalletAccountEvm7702Gasless(owner, config)
      })

      afterEach(() => {
        ownerAccount.dispose()
      })

      test('signTransaction should throw without signing the user operation', async () => {
        const promise = ownerAccount.signTransaction(TRANSACTION)

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow(message)

        expect(signTypedDataSpy).not.toHaveBeenCalled()
      })

      test('sendTransaction should throw without signing or sending the user operation', async () => {
        const promise = ownerAccount.sendTransaction(TRANSACTION)

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow(message)

        expect(signTypedDataSpy).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('transfer should throw without signing or sending the user operation', async () => {
        const promise = ownerAccount.transfer({ token: USDT_MAINNET_ADDRESS, recipient: RECIPIENT, amount: 100n })

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow(message)

        expect(signTypedDataSpy).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('approve should throw without signing or sending the user operation', async () => {
        getAllowanceMock.mockResolvedValue(0n)

        const promise = ownerAccount.approve({ token: USDT_MAINNET_ADDRESS, spender: RECIPIENT, amount: 100n })

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow(message)

        expect(signTypedDataSpy).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })
    })

    describe('quoteSendTransaction', () => {
      const DUMMY_TOKEN_COST = 500_000n
      const TX = { to: ACCOUNT.address, value: 1, data: '0x' }

      const createOwner = () => new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", { provider: EIP1193_PROVIDER })

      const spyOnSigning = (owner) => ({
        signAuthorization: jest.spyOn(owner, 'signAuthorization'),
        sign: jest.spyOn(owner, 'sign'),
        signTypedData: jest.spyOn(owner, 'signTypedData')
      })

      const expectNothingSigned = (spies) => {
        for (const spy of Object.values(spies)) {
          expect(spy).not.toHaveBeenCalled()
        }
      }

      beforeEach(() => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })
      })

      test('should throw in paymaster token mode when the paymaster RPC returns no paymaster', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP, paymaster: null },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", PAYMASTER_TOKEN_CONFIG)

        const promise = pmAccount.quoteSendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })

        await expect(promise).rejects.toBeInstanceOf(ConfigurationError)
        await expect(promise).rejects.toThrow('The paymaster RPC returned no paymaster for the user operation.')

        pmAccount.dispose()
      })

      test('should quote an undeployed EOA with an unsigned authorization and sign nothing', async () => {
        const owner = createOwner()
        const spies = spyOnSigning(owner)
        const pmAccount = new WalletAccountEvm7702Gasless(owner, PAYMASTER_TOKEN_CONFIG)

        const { fee } = await pmAccount.quoteSendTransaction(TX)

        expect(fee).toBe(600_000n)
        expect(createUserOperationMock).toHaveBeenCalledTimes(1)
        expect(createUserOperationMock.mock.calls[0][3].eip7702Auth).toEqual({
          chainId: 1n,
          address: PAYMASTER_TOKEN_CONFIG.delegationAddress
        })
        expectNothingSigned(spies)

        pmAccount.dispose()
      })

      test('quoteTransfer should quote an undeployed EOA without signing anything', async () => {
        const owner = createOwner()
        const spies = spyOnSigning(owner)
        const pmAccount = new WalletAccountEvm7702Gasless(owner, PAYMASTER_TOKEN_CONFIG)

        const { fee } = await pmAccount.quoteTransfer({
          token: USDT_MAINNET_ADDRESS,
          recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd',
          amount: 100n
        })

        expect(fee).toBe(600_000n)
        expect(createUserOperationMock).toHaveBeenCalledTimes(1)
        expect(createUserOperationMock.mock.calls[0][3].eip7702Auth).toEqual({
          chainId: 1n,
          address: PAYMASTER_TOKEN_CONFIG.delegationAddress
        })
        expectNothingSigned(spies)

        pmAccount.dispose()
      })

      test('should not reuse the quoted operation on send if the account became delegated after quoting', async () => {
        let code = '0x'
        const provider = {
          request: async ({ method }) => {
            if (method === 'eth_chainId') return '0x1'
            if (method === 'eth_getCode') return code
            if (method === 'eth_getTransactionCount') return '0x0'
            if (method === 'net_version') return '1'
            return null
          }
        }
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...PAYMASTER_TOKEN_CONFIG, provider })

        await pmAccount.quoteSendTransaction(TX)

        expect(createUserOperationMock).toHaveBeenCalledTimes(1)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)

        code = DELEGATED_CODE

        await pmAccount.sendTransaction(TX)

        // The operation quoted with the placeholder authorization is rebuilt, not reused.
        expect(createUserOperationMock).toHaveBeenCalledTimes(2)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(2)

        pmAccount.dispose()
      })

      test('should still send with a real signed authorization after quoting an undeployed EOA', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_UNDELEGATED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })

        const expectedOwner = createOwner()
        const wdkAuth = await expectedOwner.signAuthorization({ address: PAYMASTER_TOKEN_CONFIG.delegationAddress })
        const expectedAuth = {
          chainId: '0x01',
          address: wdkAuth.address,
          nonce: '0x00',
          yParity: Number(wdkAuth.signature.yParity) === 0 ? '0x0' : '0x1',
          r: wdkAuth.signature.r,
          s: wdkAuth.signature.s
        }
        expectedOwner.dispose()

        const owner = createOwner()
        const signAuthorizationSpy = jest.spyOn(owner, 'signAuthorization')
        const pmAccount = new WalletAccountEvm7702Gasless(owner, PAYMASTER_TOKEN_CONFIG)

        await pmAccount.quoteSendTransaction(TX)
        expect(signAuthorizationSpy).not.toHaveBeenCalled()

        await pmAccount.sendTransaction(TX)

        expect(signAuthorizationSpy).toHaveBeenCalledWith({
          address: PAYMASTER_TOKEN_CONFIG.delegationAddress,
          chainId: 1n,
          nonce: 0
        })
        expect(createUserOperationMock).toHaveBeenCalledTimes(2)
        expect(sendUserOperationMock.mock.calls[0][0].eip7702Auth).toEqual(expectedAuth)

        pmAccount.dispose()
      })

      test("should sign the authorization with this wallet's chain id and nonce when the owner account is on another chain", async () => {
        const providerOn = (chainId, nonce) => ({
          request: jest.fn(async ({ method }) => {
            if (method === 'eth_chainId') return chainId
            if (method === 'eth_getCode') return '0x'
            if (method === 'eth_getTransactionCount') return nonce
            return '0x1'
          })
        })
        sendJsonRpcRequestMock.mockImplementation(actualAk.sendJsonRpcRequest)
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_UNDELEGATED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })
        const provider = providerOn('0xa', '0x5')
        const owner = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", { provider: providerOn('0x1', '0x2'), chainId: 1 })
        const pmAccount = new WalletAccountEvm7702Gasless(owner, { ...PAYMASTER_TOKEN_CONFIG, provider })

        await pmAccount.sendTransaction(TX)

        const { eip7702Auth } = sendUserOperationMock.mock.calls.at(-1)[0]
        expect(eip7702Auth.chainId).toBe('0x0a')
        expect(eip7702Auth.nonce).toBe('0x05')
        expect(provider.request.mock.calls.map(([request]) => request))
          .toContainEqual({ method: 'eth_getTransactionCount', params: [ACCOUNT.address, 'pending'] })

        const signer = verifyAuthorization(
          { address: eip7702Auth.address, chainId: 10n, nonce: 5n },
          { r: eip7702Auth.r, s: eip7702Auth.s, yParity: Number(eip7702Auth.yParity) }
        )
        expect(signer).toBe(ACCOUNT.address)

        pmAccount.dispose()
      })

      test('should not sign an authorization when the provider reports chain id 0', async () => {
        sendJsonRpcRequestMock.mockImplementation(actualAk.sendJsonRpcRequest)
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_UNDELEGATED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })
        const provider = {
          request: async ({ method }) => method === 'eth_getCode' ? '0x' : '0x0'
        }
        const owner = createOwner()
        const spies = spyOnSigning(owner)
        const pmAccount = new WalletAccountEvm7702Gasless(owner, { ...PAYMASTER_TOKEN_CONFIG, provider })

        await expect(pmAccount.sendTransaction(TX)).rejects.toThrow(AssertionError)
        expectNothingSigned(spies)

        pmAccount.dispose()
      })

      test('should omit the EIP-7702 authorization when quoting for an already-delegated EOA', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          provider: DELEGATED_PROVIDER
        })

        await pmAccount.quoteSendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })

        expect(createUserOperationMock).toHaveBeenCalledTimes(1)
        expect(createUserOperationMock.mock.calls[0][3].eip7702Auth).toBeUndefined()
      })

      test('should return zero fee for sponsored transactions', async () => {
        const TX = { to: ACCOUNT.address, value: 1, data: '0x' }

        const { fee } = await account.quoteSendTransaction(TX)

        expect(fee).toBe(0n)
      })
  
      test('should return the fee in paymaster token base units for non-sponsored transactions', async () => {
        const DUMMY_TOKEN_COST = 500_000n
  
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })
  
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", PAYMASTER_TOKEN_CONFIG)
  
        const { fee } = await pmAccount.quoteSendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })
  
        expect(fee).toBe(600_000n)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          SPONSORED_CONFIG.bundlerUrl,
          { token: USDT_MAINNET_ADDRESS },
          { approveAmountPercentageMultiplier: 20 }
        )
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })
  
      test('should re-validate the merged config when a per-call override is provided', async () => {
        await expect(account.quoteSendTransaction(
          { to: ACCOUNT.address, value: 1, data: '0x' },
          { isSponsored: false }
        )).rejects.toThrow('Missing required paymaster token configuration fields: paymasterToken.')
      })

      test('should assert the provider chain before building the authorization', async () => {
        // sendJsonRpcRequestMock answers eth_chainId with 0x1 (mainnet).
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...PAYMASTER_TOKEN_CONFIG, chainId: 137 })

        await expect(pmAccount.quoteSendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }))
          .rejects.toThrow(new ConfigurationError('Provider is on chain 1 but the wallet is configured for chain 137'))

        expect(createUserOperationMock).not.toHaveBeenCalled()
      })
    })
  
    describe('sendTransaction', () => {
      const EXPECTED_USER_OP_SIGNATURE = '0x0a0e80ba705b1cae8f6414c3b912e4709e5bcb6cfbf3decb68c775fc82f7068903c0f397aca98fbd946d95c34ff92f858c5263eb6f5796089898e6a9e23c100e1c'
  
      test('should successfully send a sponsored transaction', async () => {
        const TRANSACTION = { to: ACCOUNT.address, value: 1, data: '0x' }
  
        const { hash, fee } = await account.sendTransaction(TRANSACTION)
  
        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(0n)
        expect(sendUserOperationMock).toHaveBeenCalledWith(
          { ...DUMMY_SPONSORED_OP, signature: EXPECTED_USER_OP_SIGNATURE },
          actualAk.ENTRYPOINT_V8
        )
        expect(createPaymasterUserOperationMock).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          SPONSORED_CONFIG.bundlerUrl,
          {},
          undefined
        )
      })
  
      test('should re-validate the merged config when a per-call override is provided', async () => {
        await expect(account.sendTransaction(
          { to: ACCOUNT.address, value: 1, data: '0x' },
          { isSponsored: false }
        )).rejects.toThrow('Missing required paymaster token configuration fields: paymasterToken.')
      })
  
      test('should successfully send a non-sponsored transaction with no prior quote', async () => {
        const DUMMY_TOKEN_COST = 500_000n
  
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })
  
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", PAYMASTER_TOKEN_CONFIG)
  
        const { hash, fee } = await pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })
  
        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(600_000n)
        expect(sendUserOperationMock).toHaveBeenCalledWith(
          { ...DUMMY_SPONSORED_OP, signature: EXPECTED_USER_OP_SIGNATURE },
          actualAk.ENTRYPOINT_V8
        )
      })

      test('should throw if the fee exceeds the transaction max fee configuration', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 0n
        })

        await expect(pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }))
          .rejects.toThrow('Exceeded maximum fee cost for transaction operation.')

        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should keep the account transaction max fee when the call sets it to undefined', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 0n
        })

        await expect(pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }, { transactionMaxFee: undefined }))
          .rejects.toThrow('Exceeded maximum fee cost for transaction operation.')

        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should throw if the call switches the paymaster token without its own transaction max fee', async () => {
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 600_000n
        })

        await expect(pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }, { paymasterToken: { address: OTHER_PAYMASTER_TOKEN_ADDRESS } }))
          .rejects.toThrow(new ValueError("The call options change the payment mode or paymaster token, so they must also set 'transactionMaxFee' in the new unit."))

        expect(createPaymasterUserOperationMock).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should throw if the fee with its 20% tolerance exceeds the transaction max fee configuration', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 599_999n
        })

        await expect(pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }))
          .rejects.toThrow('Exceeded maximum fee cost for transaction operation.')

        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should round the fee with its 20% tolerance down, as the paymaster approval does', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_004n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", PAYMASTER_TOKEN_CONFIG)

        const { fee } = await pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })

        expect(fee).toBe(600_004n)
      })

      test('should not send when the paymaster raises the token cost above the approved fee', async () => {
        const approvalError = new actualAk.AbstractionKitError(
          'PAYMASTER_ERROR',
          'the token paymaster approval (600000) is below the token cost of the finished UserOperation (700000).',
          { context: { approveAmount: '600000', tokenCost: '700000', quotedTokenCost: '500000' } }
        )
        createPaymasterUserOperationMock.mockRejectedValue(approvalError)

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", PAYMASTER_TOKEN_CONFIG)

        await expect(pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }))
          .rejects.toBe(approvalError)

        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should allow a fee exactly equal to the transaction max fee configuration', async () => {
        const DUMMY_TOKEN_COST = 500_000n

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 600_000n
        })

        const { hash, fee } = await pmAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })

        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(600_000n)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          SPONSORED_CONFIG.bundlerUrl,
          { token: USDT_MAINNET_ADDRESS },
          { approveAmountPercentageMultiplier: 20 }
        )
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })

      test('should skip the EIP-7702 authorization when the EOA is already delegated to the configured address', async () => {
        const delegatedAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...SPONSORED_CONFIG,
          provider: DELEGATED_PROVIDER
        })
  
        const { hash, fee } = await delegatedAccount.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' })
  
        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(0n)
        expect(createUserOperationMock.mock.calls[0][3].eip7702Auth).toBeUndefined()
      })

      test('should assert the provider chain before signing an EIP-7702 authorization', async () => {
        // sendJsonRpcRequestMock answers eth_chainId with 0x1 (mainnet).
        const mismatched = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", { ...SPONSORED_CONFIG, chainId: 137 })
        const authSpy = jest.spyOn(mismatched, '_getAuthorization')

        await expect(mismatched.sendTransaction({ to: ACCOUNT.address, value: 1, data: '0x' }))
          .rejects.toThrow(new ConfigurationError('Provider is on chain 1 but the wallet is configured for chain 137'))

        expect(createUserOperationMock).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })
    })

    describe('transfer', () => {
      test('should successfully transfer tokens with sponsored flow', async () => {
        const TRANSFER = {
          token: USDT_MAINNET_ADDRESS,
          recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd',
          amount: 100n
        }
  
        const { hash, fee } = await account.transfer(TRANSFER)
  
        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(0n)
      })
  
      test('should throw if transfer fee exceeds the transfer max fee configuration', async () => {
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transferMaxFee: 0n
        })
  
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 1_000_000n }
        })
  
        const TRANSFER = {
          token: USDT_MAINNET_ADDRESS,
          recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd',
          amount: 100n
        }
  
        await expect(pmAccount.transfer(TRANSFER))
          .rejects.toThrow('Exceeded maximum fee cost for transfer operation.')
  
        expect(createPaymasterUserOperationMock).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          SPONSORED_CONFIG.bundlerUrl,
          { token: USDT_MAINNET_ADDRESS },
          { approveAmountPercentageMultiplier: 20 }
        )
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })

      test('should allow a transfer fee equal to the transfer max fee configuration', async () => {
        const DUMMY_TOKEN_COST = 500_000n

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transferMaxFee: 600_000n
        })

        const TRANSFER = {
          token: USDT_MAINNET_ADDRESS,
          recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd',
          amount: 100n
        }

        const { hash, fee } = await pmAccount.transfer(TRANSFER)

        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(600_000n)
        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
      })

      test('should keep the account transfer max fee when the call sets it to undefined', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transferMaxFee: 0n
        })

        await expect(pmAccount.transfer({ token: USDT_MAINNET_ADDRESS, recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd', amount: 100n }, { transferMaxFee: undefined }))
          .rejects.toThrow('Exceeded maximum fee cost for transfer operation.')

        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should throw if the call switches the paymaster token without its own transfer max fee', async () => {
        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transferMaxFee: 600_000n
        })

        await expect(pmAccount.transfer({ token: USDT_MAINNET_ADDRESS, recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd', amount: 100n }, { paymasterToken: { address: OTHER_PAYMASTER_TOKEN_ADDRESS } }))
          .rejects.toThrow(new ValueError("The call options change the payment mode or paymaster token, so they must also set 'transferMaxFee' in the new unit."))

        expect(createPaymasterUserOperationMock).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test('should throw if transfer fee exceeds the transfer max fee configuration by one unit', async () => {
        const DUMMY_TOKEN_COST = 500_000n

        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: DUMMY_TOKEN_COST }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transferMaxFee: 599_999n
        })

        const TRANSFER = {
          token: USDT_MAINNET_ADDRESS,
          recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd',
          amount: 100n
        }

        await expect(pmAccount.transfer(TRANSFER))
          .rejects.toThrow('Exceeded maximum fee cost for transfer operation.')

        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })
  
      test('should re-validate the merged config when a per-call override is provided', async () => {
        const TRANSFER = {
          token: USDT_MAINNET_ADDRESS,
          recipient: '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd',
          amount: 100n
        }
  
        await expect(account.transfer(TRANSFER, { isSponsored: false }))
          .rejects.toThrow('Missing required paymaster token configuration fields: paymasterToken.')
      })
    })
  
    describe('approve', () => {
      const SPENDER = '0xa460AEbce0d3A4BecAd8ccf9D6D4861296c503Bd'
      const AMOUNT = 100n
  
      test('should throw if approving non-zero USDT on mainnet when allowance is non-zero', async () => {
        getAllowanceMock.mockResolvedValue(1n)
  
        await expect(account.approve({ token: USDT_MAINNET_ADDRESS, spender: SPENDER, amount: AMOUNT }))
          .rejects.toThrow('USDT requires the current allowance to be reset to 0 before setting a new non-zero value.')
  
        expect(getAllowanceMock).toHaveBeenCalledWith(USDT_MAINNET_ADDRESS, SPENDER)
      })
  
      test('should successfully approve a non-zero amount for USDT on mainnet when allowance is zero', async () => {
        getAllowanceMock.mockResolvedValue(0n)
  
        const abi = ['function approve(address spender, uint256 amount) returns (bool)']
        const contract = new Contract(USDT_MAINNET_ADDRESS, abi)
        const expectedData = contract.interface.encodeFunctionData('approve', [SPENDER, AMOUNT])
  
        const { hash, fee } = await account.approve({ token: USDT_MAINNET_ADDRESS, spender: SPENDER, amount: AMOUNT })
  
        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(0n)
        expect(getAllowanceMock).toHaveBeenCalledWith(USDT_MAINNET_ADDRESS, SPENDER)
        expect(createUserOperationMock.mock.calls[0][0]).toEqual([
          { to: USDT_MAINNET_ADDRESS, value: 0n, data: expectedData }
        ])
      })
  
      test('should successfully approve a zero amount for USDT on mainnet when allowance is non-zero', async () => {
        getAllowanceMock.mockResolvedValue(1n)
  
        const abi = ['function approve(address spender, uint256 amount) returns (bool)']
        const contract = new Contract(USDT_MAINNET_ADDRESS, abi)
        const expectedData = contract.interface.encodeFunctionData('approve', [SPENDER, 0])
  
        const { hash, fee } = await account.approve({ token: USDT_MAINNET_ADDRESS, spender: SPENDER, amount: 0 })
  
        expect(hash).toBe(DUMMY_USER_OP_HASH)
        expect(fee).toBe(0n)
        expect(getAllowanceMock).toHaveBeenCalledWith(USDT_MAINNET_ADDRESS, SPENDER)
        expect(createUserOperationMock.mock.calls[0][0]).toEqual([
          { to: USDT_MAINNET_ADDRESS, value: 0n, data: expectedData }
        ])
      })

      test('should throw if the fee exceeds the transaction max fee configuration', async () => {
        getAllowanceMock.mockResolvedValue(0n)
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_SPONSORED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const pmAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 0n
        })

        await expect(pmAccount.approve({ token: USDT_MAINNET_ADDRESS, spender: SPENDER, amount: AMOUNT }))
          .rejects.toThrow('Exceeded maximum fee cost for transaction operation.')

        expect(createPaymasterUserOperationMock).toHaveBeenCalledTimes(1)
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })
    })
  
    describe('when the fee of an undeployed EOA exceeds the max fee configuration', () => {
      const TX = { to: ACCOUNT.address, value: 1, data: '0x' }
      const TRANSFER = { token: USDT_MAINNET_ADDRESS, recipient: ACCOUNT.address, amount: 100n }

      test.each([
        ['signTransaction', (acct) => acct.signTransaction(TX), 'Exceeded maximum fee cost for transaction operation.'],
        ['sendTransaction', (acct) => acct.sendTransaction(TX), 'Exceeded maximum fee cost for transaction operation.'],
        ['transfer', (acct) => acct.transfer(TRANSFER), 'Exceeded maximum fee cost for transfer operation.']
      ])('%s should throw without signing anything', async (_name, call, message) => {
        createPaymasterUserOperationMock.mockResolvedValue({
          userOperation: { ...DUMMY_UNDELEGATED_OP },
          tokenQuote: { tokenCost: 500_000n }
        })

        const owner = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", { provider: EIP1193_PROVIDER })
        const signAuthorization = jest.spyOn(owner, 'signAuthorization')
        const signTypedData = jest.spyOn(owner, 'signTypedData')
        const pmAccount = new WalletAccountEvm7702Gasless(owner, {
          ...PAYMASTER_TOKEN_CONFIG,
          transactionMaxFee: 599_999n,
          transferMaxFee: 599_999n
        })

        const promise = call(pmAccount)

        await expect(promise).rejects.toBeInstanceOf(Error)
        await expect(promise).rejects.toThrow(message)

        expect(createUserOperationMock.mock.calls[0][3].eip7702Auth).toEqual({
          chainId: 1n,
          address: PAYMASTER_TOKEN_CONFIG.delegationAddress
        })
        expect(signAuthorization).not.toHaveBeenCalled()
        expect(signTypedData).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()

        pmAccount.dispose()
      })
    })

    describe('per-call delegationAddress', () => {
      const OTHER_DELEGATION_ADDRESS = '0x1111111111111111111111111111111111111111'
      const TX = { to: ACCOUNT.address, value: 1, data: '0x' }
      const TRANSFER = { token: USDT_MAINNET_ADDRESS, recipient: ACCOUNT.address, amount: 100n }
      const ERROR = "The 'delegationAddress' option can only be set when the account is created."

      const calls = [
        ['quoteSendTransaction', (acct, config) => acct.quoteSendTransaction(TX, config)],
        ['quoteTransfer', (acct, config) => acct.quoteTransfer(TRANSFER, config)],
        ['sendTransaction', (acct, config) => acct.sendTransaction(TX, config)],
        ['signTransaction', (acct, config) => acct.signTransaction(TX, config)],
        ['transfer', (acct, config) => acct.transfer(TRANSFER, config)]
      ]

      test.each(calls)('%s should reject a delegationAddress other than the account\'s and sign nothing', async (_name, call) => {
        const owner = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", { provider: EIP1193_PROVIDER })
        const signAuthorization = jest.spyOn(owner, 'signAuthorization')
        const signTypedData = jest.spyOn(owner, 'signTypedData')
        const pmAccount = new WalletAccountEvm7702Gasless(owner, PAYMASTER_TOKEN_CONFIG)

        await expect(call(pmAccount, { delegationAddress: OTHER_DELEGATION_ADDRESS })).rejects.toThrow(ERROR)

        expect(signAuthorization).not.toHaveBeenCalled()
        expect(signTypedData).not.toHaveBeenCalled()
        expect(createUserOperationMock).not.toHaveBeenCalled()
        expect(sendUserOperationMock).not.toHaveBeenCalled()
      })

      test.each(calls)('%s should accept the account\'s own delegationAddress in any case', async (_name, call) => {
        await expect(call(account, { delegationAddress: SPONSORED_CONFIG.delegationAddress.toLowerCase() })).resolves.toBeDefined()
      })

      test('should sign the authorization for the account\'s delegationAddress', async () => {
        createPaymasterUserOperationMock.mockResolvedValue({ userOperation: { ...DUMMY_UNDELEGATED_OP } })

        const owner = new actualWalletEvm.WalletAccountEvm(SEED_PHRASE, "0'/0/0", { provider: EIP1193_PROVIDER })
        const signAuthorization = jest.spyOn(owner, 'signAuthorization')
        const sponsoredAccount = new WalletAccountEvm7702Gasless(owner, SPONSORED_CONFIG)

        await sponsoredAccount.sendTransaction(TX)

        expect(createUserOperationMock.mock.calls[0][3].eip7702Auth).toEqual({
          chainId: 1n,
          address: SPONSORED_CONFIG.delegationAddress
        })
        expect(signAuthorization).toHaveBeenCalledTimes(1)
        expect(signAuthorization.mock.calls[0][0].address).toBe(SPONSORED_CONFIG.delegationAddress)
      })

      test('should key cached quotes on the delegationAddress', () => {
        const key = (delegationAddress) => WalletAccountEvm7702Gasless._getTxKey(TX, { ...PAYMASTER_TOKEN_CONFIG, delegationAddress })

        expect(key(SPONSORED_CONFIG.delegationAddress)).not.toBe(key(OTHER_DELEGATION_ADDRESS))
        expect(key(SPONSORED_CONFIG.delegationAddress)).toBe(key(SPONSORED_CONFIG.delegationAddress.toLowerCase()))
      })
    })

    describe('toReadOnlyAccount', () => {
      test('should return a read-only copy of the account', async () => {
        const readOnlyAccount = await account.toReadOnlyAccount()
  
        expect(readOnlyAccount).toBeInstanceOf(WalletAccountReadOnlyEvm7702Gasless)
        expect(await readOnlyAccount.getAddress()).toBe(ACCOUNT.address)
      })
    })
  
    describe('dispose', () => {
      test('should dispose the wallet account and erase the private key', async () => {
        const disposableAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)
  
        disposableAccount.dispose()
  
        expect(disposableAccount.keyPair.privateKey).toBeNull()
      })

      test('should expose the disposed state', () => {
        const disposableAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)

        expect(disposableAccount.disposed).toBe(false)

        disposableAccount.dispose()

        expect(disposableAccount.disposed).toBe(true)
      })

      test('should be idempotent', () => {
        const disposableAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)

        disposableAccount.dispose()

        expect(() => disposableAccount.dispose()).not.toThrow()
        expect(disposableAccount.disposed).toBe(true)
      })

      test('should throw DisposalError from signing methods once disposed', async () => {
        const disposableAccount = new WalletAccountEvm7702Gasless(SEED_PHRASE, "0'/0/0", SPONSORED_CONFIG)

        disposableAccount.dispose()

        const ZERO = '0x0000000000000000000000000000000000000000'
        const typedData = {
          domain: { name: 'Test', version: '1', chainId: 1 },
          types: { Mail: [{ name: 'contents', type: 'string' }] },
          message: { contents: 'hello' }
        }
        const tx = { to: ZERO, value: 0 }

        await expect(disposableAccount.sign('message')).rejects.toThrow(DisposalError)
        await expect(disposableAccount.signTypedData(typedData)).rejects.toThrow(DisposalError)
        await expect(disposableAccount.signTransaction(tx)).rejects.toThrow(DisposalError)
        await expect(disposableAccount.approve({ token: ZERO, spender: ZERO, amount: 1 })).rejects.toThrow(DisposalError)
        await expect(disposableAccount.sendTransaction(tx)).rejects.toThrow(DisposalError)
        await expect(disposableAccount.transfer({ token: ZERO, recipient: ZERO, amount: 1 })).rejects.toThrow(DisposalError)
      })
    })
  })
})
