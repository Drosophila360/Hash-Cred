// SPDX-License-Identifier: MIT

pragma solidity ^0.8.24;

import {Test, Vm} from "forge-std/Test.sol";
import {AnchorRegistry} from "../src/AnchorRegistry.sol";
import {DeployAnchorRegistry} from "../script/DeployAnchorRegistry.s.sol";

contract AnchorRegistryTest is Test {
    AnchorRegistry public anchorRegistry;
    address internal admin = makeAddr("admin");
    address internal issuer = makeAddr("issuer");
    address internal other = makeAddr("other");

    bytes32 internal constant ROOT = keccak256("merkle root");
    bytes32 internal constant CREDENTIAL = keccak256("credential");

    function setUp() public {
        vm.prank(admin);
        anchorRegistry = new AnchorRegistry();
    }

    function testConstructorSetsDeployerAsAdminAndAuthorizedIssuer() public view {
        assertEq(anchorRegistry.admin(), admin);
        assertTrue(anchorRegistry.authorizedIssuers(admin));
        assertFalse(anchorRegistry.authorizedIssuers(issuer));
    }

    function testConstructorEmitsInitializationEvents() public {
        vm.recordLogs();
        vm.prank(other);
        AnchorRegistry deployed = new AnchorRegistry();
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(logs.length, 2);
        assertEq(logs[0].emitter, address(deployed));
        assertEq(logs[0].topics[0], keccak256("AdminTransferred(address,address)"));
        assertEq(address(uint160(uint256(logs[0].topics[1]))), address(0));
        assertEq(address(uint160(uint256(logs[0].topics[2]))), other);
        assertEq(logs[1].topics[0], keccak256("IssuerAuthorized(address,bool)"));
        assertEq(address(uint160(uint256(logs[1].topics[1]))), other);
        assertTrue(abi.decode(logs[1].data, (bool)));
    }

    function testTransferAdminUpdatesAdminAndEmitsEvent() public {
        vm.expectEmit(true, true, false, true, address(anchorRegistry));
        emit AnchorRegistry.AdminTransferred(admin, other);
        vm.prank(admin);
        anchorRegistry.transferAdmin(other);

        assertEq(anchorRegistry.admin(), other);
        assertTrue(anchorRegistry.authorizedIssuers(admin));
    }

    function testTransferAdminRevertsForNonAdminOrZeroAddress() public {
        vm.expectRevert(AnchorRegistry.AnchorRegistry__NotAdmin.selector);
        vm.prank(other);
        anchorRegistry.transferAdmin(other);

        vm.expectRevert(AnchorRegistry.AnchorRegistry__ZeroAddress.selector);
        vm.prank(admin);
        anchorRegistry.transferAdmin(address(0));
    }

    function testTransferredAdminCanAdministerAndPreviousAdminCannot() public {
        vm.prank(admin);
        anchorRegistry.transferAdmin(other);

        vm.prank(other);
        anchorRegistry.setIssuerAuthorization(issuer, true);
        assertTrue(anchorRegistry.authorizedIssuers(issuer));

        vm.expectRevert(AnchorRegistry.AnchorRegistry__NotAdmin.selector);
        vm.prank(admin);
        anchorRegistry.setIssuerAuthorization(issuer, false);
    }

    function testSetIssuerAuthorizationUpdatesStatusAndEmitsEvents() public {
        vm.expectEmit(true, false, false, true, address(anchorRegistry));
        emit AnchorRegistry.IssuerAuthorized(issuer, true);
        vm.prank(admin);
        anchorRegistry.setIssuerAuthorization(issuer, true);
        assertTrue(anchorRegistry.authorizedIssuers(issuer));

        vm.expectEmit(true, false, false, true, address(anchorRegistry));
        emit AnchorRegistry.IssuerAuthorized(issuer, false);
        vm.prank(admin);
        anchorRegistry.setIssuerAuthorization(issuer, false);
        assertFalse(anchorRegistry.authorizedIssuers(issuer));
    }

    function testSetIssuerAuthorizationRevertsForNonAdminOrZeroAddress() public {
        vm.expectRevert(AnchorRegistry.AnchorRegistry__NotAdmin.selector);
        vm.prank(other);
        anchorRegistry.setIssuerAuthorization(issuer, true);

        vm.expectRevert(AnchorRegistry.AnchorRegistry__ZeroAddress.selector);
        vm.prank(admin);
        anchorRegistry.setIssuerAuthorization(address(0), true);
    }

    function testAuthorizedIssuerCanPublishRootAndReadBatch() public {
        vm.prank(admin);
        anchorRegistry.setIssuerAuthorization(issuer, true);
        vm.warp(1_700_000_000);
        string memory batchId = "batch-001";

        vm.expectEmit(true, true, false, true, address(anchorRegistry));
        emit AnchorRegistry.RootPublished(ROOT, issuer, batchId, uint64(block.timestamp));
        vm.prank(issuer);
        anchorRegistry.publishRoot(ROOT, batchId);

        assertTrue(anchorRegistry.isRootAnchored(ROOT));
        (address recordedIssuer, string memory recordedBatchId, uint64 publishedAt, bool exists) =
            anchorRegistry.getBatch(ROOT);
        assertEq(recordedIssuer, issuer);
        assertEq(recordedBatchId, batchId);
        assertEq(publishedAt, uint64(block.timestamp));
        assertTrue(exists);
    }

    function testPublishRootAllowsAdminAndEmptyBatchId() public {
        vm.prank(admin);
        anchorRegistry.publishRoot(ROOT, "");
        (address recordedIssuer, string memory batchId,, bool exists) = anchorRegistry.getBatch(ROOT);
        assertEq(recordedIssuer, admin);
        assertEq(batchId, "");
        assertTrue(exists);
    }

    function testPublishRootRevertsForUnauthorizedIssuerZeroRootAndDuplicate() public {
        vm.expectRevert(AnchorRegistry.AnchorRegistry__NotAuthorizedIssuer.selector);
        vm.prank(other);
        anchorRegistry.publishRoot(ROOT, "batch");

        vm.expectRevert(AnchorRegistry.AnchorRegistry__ZeroHash.selector);
        vm.prank(admin);
        anchorRegistry.publishRoot(bytes32(0), "batch");

        vm.prank(admin);
        anchorRegistry.publishRoot(ROOT, "first");
        vm.expectRevert(abi.encodeWithSelector(AnchorRegistry.AnchorRegistry__RootAlreadyPublished.selector, ROOT));
        vm.prank(admin);
        anchorRegistry.publishRoot(ROOT, "second");

        (,,, bool exists) = anchorRegistry.getBatch(ROOT);
        assertTrue(exists);
    }

    function testUnknownRootReturnsDefaultBatchAndIsNotAnchored() public view {
        assertFalse(anchorRegistry.isRootAnchored(ROOT));
        (address recordedIssuer, string memory batchId, uint64 publishedAt, bool exists) = anchorRegistry.getBatch(ROOT);
        assertEq(recordedIssuer, address(0));
        assertEq(batchId, "");
        assertEq(publishedAt, 0);
        assertFalse(exists);
    }

    function testAuthorizedIssuerCanRevokeCredentialAndReadRevocation() public {
        vm.prank(admin);
        anchorRegistry.setIssuerAuthorization(issuer, true);
        vm.warp(1_700_000_123);

        vm.expectEmit(true, true, false, true, address(anchorRegistry));
        emit AnchorRegistry.CredentialRevoked(CREDENTIAL, issuer, uint64(block.timestamp));
        vm.prank(issuer);
        anchorRegistry.revokeCredential(CREDENTIAL);

        assertTrue(anchorRegistry.revokedCredentials(CREDENTIAL));
        assertEq(anchorRegistry.revokedBy(CREDENTIAL), issuer);
        assertTrue(anchorRegistry.isCredentialRevoked(CREDENTIAL));
    }

    function testRevokeCredentialRevertsForUnauthorizedIssuerZeroHashAndDuplicate() public {
        vm.expectRevert(AnchorRegistry.AnchorRegistry__NotAuthorizedIssuer.selector);
        vm.prank(other);
        anchorRegistry.revokeCredential(CREDENTIAL);

        vm.expectRevert(AnchorRegistry.AnchorRegistry__ZeroHash.selector);
        vm.prank(admin);
        anchorRegistry.revokeCredential(bytes32(0));

        vm.prank(admin);
        anchorRegistry.revokeCredential(CREDENTIAL);
        vm.expectRevert(abi.encodeWithSelector(AnchorRegistry.AnchorRegistry__AlreadyRevoked.selector, CREDENTIAL));
        vm.prank(admin);
        anchorRegistry.revokeCredential(CREDENTIAL);

        assertTrue(anchorRegistry.isCredentialRevoked(CREDENTIAL));
        assertEq(anchorRegistry.revokedBy(CREDENTIAL), admin);
    }

    function testUnknownCredentialIsNotRevoked() public view {
        assertFalse(anchorRegistry.isCredentialRevoked(CREDENTIAL));
        assertFalse(anchorRegistry.revokedCredentials(CREDENTIAL));
        assertEq(anchorRegistry.revokedBy(CREDENTIAL), address(0));
    }

    function testDeployScriptDeploysRegistryAndReturnsAddress() public {
        DeployAnchorRegistry deployScript = new DeployAnchorRegistry();
        vm.recordLogs();
        AnchorRegistry deployed = deployScript.run();

        assertTrue(address(deployed).code.length > 0);
        assertEq(deployed.admin(), tx.origin);
        assertTrue(deployed.authorizedIssuers(tx.origin));
    }
}
