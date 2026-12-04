import { WebApi } from 'azure-devops-node-api';
import {
  ItemContentType,
  VersionControlChangeType,
} from 'azure-devops-node-api/interfaces/GitInterfaces';
import { votePullRequest } from './feature';
import { createPullRequest } from '../create-pull-request/feature';
import {
  getTestConnection,
  shouldSkipIntegrationTest,
} from '@/shared/test/test-helpers';

const shouldSkip = shouldSkipIntegrationTest();
const describeOrSkip = shouldSkip ? describe.skip : describe;

describeOrSkip('votePullRequest integration', () => {
  let connection: WebApi;
  let projectName: string;
  let repositoryId: string;
  let defaultBranchRef: string;
  let pullRequestId: number;
  let userId: string;

  const timestamp = Date.now();
  const randomSuffix = Math.floor(Math.random() * 1000);
  const uniqueBranchName = `vote-test-${timestamp}-${randomSuffix}`;

  const getStoredVote = async (): Promise<number | undefined> => {
    const gitApi = await connection.getGitApi();
    const reviewers = await gitApi.getPullRequestReviewers(
      repositoryId,
      pullRequestId,
      projectName,
    );
    return reviewers.find((reviewer) => reviewer.id === userId)?.vote;
  };

  beforeAll(async () => {
    projectName = process.env.AZURE_DEVOPS_DEFAULT_PROJECT || '';
    if (!projectName) {
      throw new Error('AZURE_DEVOPS_DEFAULT_PROJECT must be set for this test');
    }

    const testConnection = await getTestConnection();
    if (!testConnection) {
      throw new Error(
        'Connection should be available when integration tests are enabled',
      );
    }
    connection = testConnection;

    const connectionData = await connection.connect();
    userId = connectionData.authenticatedUser?.id || '';
    if (!userId) {
      throw new Error('Unable to determine the authenticated user');
    }

    const gitApi = await connection.getGitApi();

    repositoryId = process.env.AZURE_DEVOPS_DEFAULT_REPOSITORY || '';
    if (!repositoryId) {
      const repos = await gitApi.getRepositories(projectName);
      if (!repos || repos.length === 0 || !repos[0].id) {
        throw new Error(
          'No repositories found. Set AZURE_DEVOPS_DEFAULT_REPOSITORY to run pull request integration tests.',
        );
      }
      repositoryId = repos[0].id;
    }

    const repository = await gitApi.getRepository(repositoryId, projectName);
    defaultBranchRef = repository.defaultBranch || 'refs/heads/main';

    const defaultBranchName = defaultBranchRef.replace('refs/heads/', '');
    const commits = await gitApi.getCommits(
      repositoryId,
      {
        $top: 1,
        itemVersion: {
          version: defaultBranchName,
          versionType: 0,
        },
      },
      projectName,
    );

    if (!commits || commits.length === 0 || !commits[0].commitId) {
      throw new Error('No commits found in repository');
    }

    const baseCommitId = commits[0].commitId;

    const refUpdate = {
      name: `refs/heads/${uniqueBranchName}`,
      oldObjectId: '0000000000000000000000000000000000000000',
      newObjectId: baseCommitId,
    };

    const updateResult = await gitApi.updateRefs(
      [refUpdate],
      repositoryId,
      projectName,
    );

    if (
      !updateResult ||
      updateResult.length === 0 ||
      !updateResult[0].success
    ) {
      throw new Error('Failed to create new branch');
    }

    const changedFilePath = `/mcp-vote-test-${timestamp}.md`;

    await gitApi.createPush(
      {
        refUpdates: [
          {
            name: `refs/heads/${uniqueBranchName}`,
            oldObjectId: baseCommitId,
          },
        ],
        commits: [
          {
            comment: 'Add file for PR vote integration tests',
            changes: [
              {
                changeType: VersionControlChangeType.Add,
                item: { path: changedFilePath },
                newContent: {
                  content: `# Test File\n\nCreated at ${new Date().toISOString()}\n`,
                  contentType: ItemContentType.RawText,
                },
              },
            ],
          },
        ],
      },
      repositoryId,
      projectName,
    );

    const pr = await createPullRequest(connection, projectName, repositoryId, {
      title: `PR vote test ${timestamp}-${randomSuffix}`,
      description: 'PR created for vote integration tests',
      sourceRefName: `refs/heads/${uniqueBranchName}`,
      targetRefName: defaultBranchRef,
      isDraft: true,
    });

    pullRequestId = pr.pullRequestId!;
  });

  afterAll(async () => {
    const gitApi = await connection.getGitApi();

    if (pullRequestId) {
      try {
        await gitApi.updatePullRequest(
          {
            status: 2, // Abandoned
          },
          repositoryId,
          pullRequestId,
          projectName,
        );
      } catch {
        // ignore cleanup errors
      }
    }

    try {
      const refs = await gitApi.getRefs(
        repositoryId,
        projectName,
        `heads/${uniqueBranchName}`,
      );
      const branchObjectId = refs?.[0]?.objectId;
      if (branchObjectId) {
        await gitApi.updateRefs(
          [
            {
              name: `refs/heads/${uniqueBranchName}`,
              oldObjectId: branchObjectId,
              newObjectId: '0000000000000000000000000000000000000000',
            },
          ],
          repositoryId,
          projectName,
        );
      }
    } catch {
      // ignore cleanup errors
    }
  });

  test('should vote waiting for author', async () => {
    const result = await votePullRequest(
      connection,
      projectName,
      repositoryId,
      pullRequestId,
      {
        pullRequestId,
        vote: 'waitingForAuthor',
      },
    );

    expect(result.reviewer.id).toBe(userId);
    expect(result.reviewer.vote).toBe('waitingForAuthor');
    expect(await getStoredVote()).toBe(-5);
  }, 30000);

  // Fails if a branch policy blocks authors from approving their own changes
  test('should vote approved with repositoryId derived from pullRequestId', async () => {
    const result = await votePullRequest(
      connection,
      projectName,
      undefined,
      pullRequestId,
      {
        pullRequestId,
        vote: 'approved',
      },
    );

    expect(result.reviewer.vote).toBe('approved');
    expect(await getStoredVote()).toBe(10);
  }, 30000);

  test('should reset the vote', async () => {
    const result = await votePullRequest(
      connection,
      projectName,
      repositoryId,
      pullRequestId,
      {
        pullRequestId,
        vote: 'noVote',
      },
    );

    expect(result.reviewer.vote).toBe('noVote');
    expect(await getStoredVote()).toBe(0);
  }, 30000);
});
